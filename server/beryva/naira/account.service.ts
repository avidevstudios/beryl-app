import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { NairaAccount, type INairaAccount } from "@/models/beryva/naira/NairaAccount";
import { NairaOperation } from "@/models/beryva/naira/NairaOperation";
import { accountsProvider, nairaModes } from "@/server/beryva/naira/providers";
import { ProviderRejectedError, ProviderUnavailableError, type AccountsProvider, type ProviderDeposit, type ProviderInfo } from "@/server/beryva/naira/providers/types";
import { simulatedDepositEvent } from "@/server/beryva/naira/providers/simulated";
import { LEDGER, postJournal, userBalance } from "@/server/beryva/naira/ledger";
import { kycStatus, kycView, type KycView } from "@/server/beryva/naira/kyc.service";
import { usedToday } from "@/server/beryva/naira/checks";
import { auditNaira, failNaira, nairaAccess, nairaLimited, oid, SYSTEM_CONTEXT, type NairaFailure } from "@/server/beryva/naira/common";
import { notifyNaira } from "@/server/beryva/naira/notify";
import { toNairaViews, type NairaOpView } from "@/server/beryva/naira/views";
import { treasuryReady } from "@/server/beryva/naira/treasury";
import type { KeyActor } from "@/server/beryva/lock/lock.service";
import { NAIRA_MIN_TIER, RECONCILE_LOOKBACK_HOURS, type TierLimits } from "@/lib/beryva/naira/config";
import { limitsFor } from "@/server/beryva/controls";

/**
 * Phase I-7: the person's naira account: its number at the accounts
 * provider (bank name, number and name, with Copy and Share on screen),
 * the balance (from the ledger), the tier and its limits, and deposits.
 *
 * Deposits reach the ledger in one way, `creditDeposit`, whichever way
 * they're found: the provider's webhook, "Check for deposits", or the
 * daily reconciliation. Each provider payment is one operation (unique
 * provider reference) and one journal (idempotency key), so it's credited
 * exactly once.
 */
export interface NairaAccountView {
  bankName: string;
  accountNumber: string;
  accountName: string;
}

export interface NairaSummaryView {
  balance: number;
  account: NairaAccountView | null;
  kyc: KycView;
  limits: TierLimits;
  usedToday: { out: number; trade: number };
  modes: { accounts: ProviderInfo; kyc: ProviderInfo; desk: ProviderInfo };
  payoutsReady: boolean;
  tradeReady: boolean;
  /** The simulator's "Simulate a deposit" is available. */
  canSimulateDeposit: boolean;
  recent: NairaOpView[];
}

export function accountReferenceFor(userId: string): string {
  return `beryva-${userId}`;
}

function accountView(a: INairaAccount): NairaAccountView {
  return { bankName: a.bankName, accountNumber: a.accountNumber, accountName: a.accountName };
}

export async function nairaAccountOf(userId: string): Promise<INairaAccount | null> {
  await connectToDatabase();
  return NairaAccount.findOne({ userId: oid(userId) });
}

export async function nairaSummary(actor: KeyActor): Promise<{ ok: true; summary: NairaSummaryView } | NairaFailure> {
  const denied = await nairaLimited("read", actor.userId);
  if (denied) return denied;
  const access = await nairaAccess(actor);
  if (access) return access;
  const me = oid(actor.userId);
  const [balance, account, kyc, status, used, recent] = await Promise.all([
    userBalance(me),
    nairaAccountOf(actor.userId),
    kycView(actor.userId),
    kycStatus(actor.userId),
    usedToday(me),
    recentOps(me, 5),
  ]);
  const provider = accountsProvider();
  return {
    ok: true,
    summary: {
      balance,
      account: account ? accountView(account) : null,
      kyc,
      limits: await limitsFor(actor.userId, status.tier),
      usedToday: { out: used.out, trade: used.trade },
      modes: nairaModes(),
      payoutsReady: provider.payoutsReady(),
      tradeReady: treasuryReady(),
      canSimulateDeposit: provider.info.mode === "simulated" && Boolean(account),
      recent,
    },
  };
}

/** The latest naira operations this person sees (theirs, and transfers to them), confirmed or on their way. */
export async function recentOps(me: ReturnType<typeof oid>, limit: number): Promise<NairaOpView[]> {
  await connectToDatabase();
  const ops = await NairaOperation.find({
    $or: [{ userId: me }, { counterpartyUserId: me, kind: "transfer", status: "completed" }],
    status: { $nin: ["draft", "cancelled"] },
  })
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit);
  return toNairaViews(me, ops);
}

export async function openNairaAccount(actor: KeyActor): Promise<{ ok: true; account: NairaAccountView } | NairaFailure> {
  const denied = await nairaLimited("account", actor.userId);
  if (denied) return denied;
  const access = await nairaAccess(actor);
  if (access) return access;
  const existing = await nairaAccountOf(actor.userId);
  if (existing) return { ok: true, account: accountView(existing) };
  const status = await kycStatus(actor.userId);
  if (status.tier < NAIRA_MIN_TIER) return failNaira("tier_required", "Verify your phone number first (Settings, then Profile). Naira needs Tier 1.");
  const user = await User.findById(oid(actor.userId)).select("email name").lean();
  if (!user) return failNaira("not_found");
  // Phase W-1: wallet-only accounts have no email yet, and the bank partner needs one for the account number.
  if (!user.email) return failNaira("bad_input", "Add an email address first (Settings, then Sign-in). The bank partner needs one for your account number.");

  const provider = accountsProvider();
  const accountReference = accountReferenceFor(actor.userId);
  let details;
  try {
    details = await provider.createAccount({ accountReference, name: status.legalName ?? user.name, email: user.email });
  } catch (err) {
    if (err instanceof ProviderUnavailableError) return failNaira("provider_unavailable");
    if (err instanceof ProviderRejectedError) return failNaira("provider_rejected", `${provider.info.label} couldn't make your account number: ${err.message}`);
    throw err;
  }
  try {
    const row = await NairaAccount.create({ userId: oid(actor.userId), provider: provider.info.name, ...details });
    await auditNaira({ userId: actor.userId, action: "naira_account_created", context: actor.context, detail: `${provider.info.name} ${details.bankName} ••${details.accountNumber.slice(-4)}` });
    return { ok: true, account: accountView(row) };
  } catch (err) {
    if ((err as { code?: number }).code === 11000) {
      const again = await nairaAccountOf(actor.userId);
      if (again) return { ok: true, account: accountView(again) };
    }
    throw err;
  }
}

export type CreditResult = "credited" | "duplicate" | "unknown_account" | "not_paid" | "mismatch" | "unverified";

/**
 * Credits one provider deposit, at most once. `verify` asks the provider
 * about it again first (webhooks are never trusted on their own).
 */
export async function creditDeposit(provider: AccountsProvider, deposit: ProviderDeposit, opts: { verify: boolean }): Promise<CreditResult> {
  await connectToDatabase();
  let d = deposit;
  if (opts.verify) {
    const fresh = await provider.getDeposit(deposit.transactionReference);
    if (!fresh) return "unverified";
    if (fresh.amount !== deposit.amount || fresh.accountReference !== deposit.accountReference) return "mismatch";
    d = { ...deposit, ...fresh, senderName: fresh.senderName ?? deposit.senderName, senderBank: fresh.senderBank ?? deposit.senderBank };
  }
  if (!d.paid) return "not_paid";
  const account = await NairaAccount.findOne({ provider: provider.info.name, accountReference: d.accountReference }).lean();
  if (!account) return "unknown_account";

  const key = `deposit:${provider.info.name}:${d.transactionReference}`;
  let op = await NairaOperation.findOne({ provider: provider.info.name, providerRef: d.transactionReference });
  if (!op) {
    try {
      op = await NairaOperation.create({
        userId: account.userId,
        idempotencyKey: key,
        kind: "deposit",
        status: "completed",
        amount: d.amount,
        fee: 0,
        deposit: { senderName: d.senderName ?? null, senderBank: d.senderBank ?? null, paidAt: d.paidAt },
        provider: provider.info.name,
        providerRef: d.transactionReference,
        completedAt: d.paidAt,
      });
    } catch (err) {
      if ((err as { code?: number }).code !== 11000) throw err;
      op = await NairaOperation.findOne({ provider: provider.info.name, providerRef: d.transactionReference });
      if (!op) throw err;
    }
  }
  const posted = await postJournal({
    idempotencyKey: key,
    kind: "deposit",
    lines: [{ debit: LEDGER.bank(provider.info.name), credit: LEDGER.user(account.userId), amount: d.amount }],
    opId: op._id,
    memo: d.senderName ? `from ${d.senderName}`.slice(0, 200) : undefined,
    at: d.paidAt,
  });
  if (!posted.ok) throw new Error(`deposit posting failed: ${posted.reason}`);
  if (posted.reused) return "duplicate";
  await auditNaira({ userId: account.userId, action: "naira_deposit", context: SYSTEM_CONTEXT, opId: op._id, amount: d.amount, detail: `${provider.info.name} ${d.transactionReference}`.slice(0, 120) });
  await notifyNaira(op, "naira_deposit");
  return "credited";
}

/** "Check for deposits": reads this person's recent deposits from the provider and credits any the webhook hasn't. */
export async function pullDeposits(actor: KeyActor): Promise<{ ok: true; credited: number } | NairaFailure> {
  const denied = await nairaLimited("pull", actor.userId);
  if (denied) return denied;
  const access = await nairaAccess(actor);
  if (access) return access;
  const account = await nairaAccountOf(actor.userId);
  if (!account) return failNaira("no_account");
  const provider = accountsProvider();
  if (account.provider !== provider.info.name) return { ok: true, credited: 0 };
  try {
    return { ok: true, credited: await pullAccount(provider, account) };
  } catch (err) {
    if (err instanceof ProviderUnavailableError || err instanceof ProviderRejectedError) return failNaira("provider_unavailable");
    throw err;
  }
}

export async function pullAccount(provider: AccountsProvider, account: Pick<INairaAccount, "accountReference">): Promise<number> {
  const since = new Date(Date.now() - RECONCILE_LOOKBACK_HOURS * 60 * 60 * 1000);
  const deposits = await provider.listDeposits(account.accountReference, since);
  let credited = 0;
  for (const d of deposits) if ((await creditDeposit(provider, d, { verify: false })) === "credited") credited++;
  return credited;
}

/**
 * The simulator's "Simulate a deposit": a bank transfer into your own
 * simulated account, sent through the real webhook path (signed, stored,
 * processed once). Only when the accounts provider is the simulator.
 */
export async function simulateDeposit(actor: KeyActor, input: { amount: number; senderName: string }): Promise<{ ok: true; result: string } | NairaFailure> {
  const denied = await nairaLimited("simulate", actor.userId);
  if (denied) return denied;
  const access = await nairaAccess(actor);
  if (access) return access;
  const provider = accountsProvider();
  if (provider.info.mode !== "simulated") return failNaira("not_found", "Deposits are simulated only with the BitKorra simulator. Use your provider's sandbox tools instead.");
  const account = await nairaAccountOf(actor.userId);
  if (!account) return failNaira("no_account");
  const event = simulatedDepositEvent({ accountReference: account.accountReference, amount: input.amount, senderName: input.senderName });
  if (!event) return failNaira("not_found", "The simulator isn't set up on this server (NAIRA_SIMULATOR_SECRET).");
  const { ingestWebhook } = await import("@/server/beryva/naira/webhook.service");
  const res = await ingestWebhook(provider, event.rawBody, new Headers({ "monnify-signature": event.signature }));
  return { ok: true, result: res.result };
}

