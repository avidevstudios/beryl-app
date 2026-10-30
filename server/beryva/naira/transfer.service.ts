import { moneyBlock } from "@/server/beryva/controls";
import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { BeryvaAccount } from "@/models/beryva/BeryvaAccount";
import { BeryvaWallet } from "@/models/beryva/BeryvaWallet";
import { NairaOperation, type INairaOperation } from "@/models/beryva/naira/NairaOperation";
import { accountsProvider } from "@/server/beryva/naira/providers";
import { ProviderRejectedError, ProviderUnavailableError, type PayoutStatus } from "@/server/beryva/naira/providers/types";
import { LEDGER, postJournal, userBalance } from "@/server/beryva/naira/ledger";
import { kycStatus } from "@/server/beryva/naira/kyc.service";
import { outflowRefusal } from "@/server/beryva/naira/checks";
import { consumeNairaApproval, nairaIntentHash } from "@/server/beryva/naira/approval";
import { auditNaira, failNaira, nairaAccess, nairaLimited, oid, SYSTEM_CONTEXT, type NairaFailure, type NairaReason } from "@/server/beryva/naira/common";
import { notifyNaira } from "@/server/beryva/naira/notify";
import { toNairaView, type NairaOpView } from "@/server/beryva/naira/views";
import { nairaAccountOf } from "@/server/beryva/naira/account.service";
import { isBlockedEitherWay, type RecipientView } from "@/server/beryva/send/recipients";
import type { KeyActor } from "@/server/beryva/lock/lock.service";
import { namesMatch } from "@/lib/beryva/naira/names";
import { formatNaira } from "@/lib/beryva/naira/money";
import { bankPayoutFee, MIN_TRANSFER, NAIRA_DRAFT_TTL_MINUTES, NAIRA_STATUS_CHECK_SECONDS, TIER_LIMITS } from "@/lib/beryva/naira/config";

/**
 * Phase I-7: naira out of a balance.
 *
 * - To another Beryva user by @username: instant and free, inside the
 *   ledger (one journal: the sender's balance to the recipient's).
 * - To any Nigerian bank: the bank list, the account name looked up at the
 *   bank before the review (and kept with the payout), the fee shown. The
 *   money and fee move to "payouts in flight" when it's confirmed; the
 *   provider's answer (right away, by webhook, or a later status check)
 *   settles it, or a failure puts both back.
 *
 * Both are reviewed first (a draft with an intent hash), then confirmed
 * with the Beryva lock on the naira key page. Limits and fraud checks run
 * at the review and again inside the ledger posting at confirm.
 */
export type NairaResult = { ok: true; op: NairaOpView; reused?: boolean } | NairaFailure;

function draftExpiry(): Date {
  return new Date(Date.now() + NAIRA_DRAFT_TTL_MINUTES * 60_000);
}

async function existingDraft(me: Types.ObjectId, idempotencyKey: string): Promise<INairaOperation | null> {
  return NairaOperation.findOne({ userId: me, idempotencyKey });
}

/** Checks shared by both reviews: access, tier, a naira account, the amount, the balance and the limits. */
async function reviewChecks(actor: KeyActor, amount: number, fee: number): Promise<{ ok: true; tier: 1 | 2 | 3; legalName: string | null; profileName: string } | NairaFailure> {
  const access = await nairaAccess(actor);
  if (access) return access;
  const status = await kycStatus(actor.userId);
  if (status.tier < 1) return failNaira("tier_required", "Verify your phone number first (Settings, then Profile). Naira needs Tier 1.");
  if (!(await nairaAccountOf(actor.userId))) return failNaira("no_account");
  if (!Number.isSafeInteger(amount) || amount < MIN_TRANSFER) return failNaira("too_small", `The least you can send is ${formatNaira(MIN_TRANSFER)}.`);
  const balance = await userBalance(actor.userId);
  if (amount + fee > balance) {
    return failNaira("insufficient", fee > 0 ? `That's more than your balance of ${formatNaira(balance)} (this needs ${formatNaira(amount + fee)} with the fee).` : `That's more than your balance of ${formatNaira(balance)}.`);
  }
  const refused = await outflowRefusal({ userId: oid(actor.userId), tier: status.tier, amount, sessionId: actor.sessionId });
  if (refused) return failNaira(refused.code, refused.message);
  return { ok: true, tier: status.tier as 1 | 2 | 3, legalName: status.legalName, profileName: status.profileName };
}

// ---------------------------------------------------------------------------
// Recipients

/**
 * A Beryva user who can receive naira: same rules as crypto by username
 * (their "send to me by username" setting, no blocks either way; anything
 * else is "not found"), plus a Beryva wallet and Tier 1.
 */
export async function nairaRecipient(actor: KeyActor, username: string): Promise<{ ok: true; recipient: Omit<RecipientView, "address"> } | NairaFailure> {
  await connectToDatabase();
  const user = await User.findOne({ username: username.trim().replace(/^@/, "").toLowerCase() }).select("name username avatarUrl phoneVerified").lean();
  if (!user) return failNaira("recipient_not_found");
  const me = oid(actor.userId);
  if (user._id.equals(me)) return failNaira("self");
  const [blocked, account, wallet] = await Promise.all([
    isBlockedEitherWay(me, user._id),
    BeryvaAccount.findOne({ userId: user._id }).select("sendByUsername").lean(),
    BeryvaWallet.exists({ userId: user._id }),
  ]);
  if (blocked || !account || account.sendByUsername === false) return failNaira("recipient_not_found");
  if (!wallet || !user.phoneVerified) return failNaira("recipient_not_ready", `@${user.username} can't receive naira yet: they need a BitKorra wallet and a verified phone number.`);
  return { ok: true, recipient: { userId: user._id.toString(), name: user.name, username: user.username, avatarUrl: user.avatarUrl ?? null } };
}

export async function lookupNairaRecipient(actor: KeyActor, username: string): Promise<{ ok: true; recipient: Omit<RecipientView, "address"> } | NairaFailure> {
  const denied = await nairaLimited("resolve", actor.userId);
  if (denied) return denied;
  const access = await nairaAccess(actor);
  if (access) return access;
  return nairaRecipient(actor, username);
}

// ---------------------------------------------------------------------------
// Reviews

export async function draftTransfer(actor: KeyActor, input: { idempotencyKey: string; username: string; amount: number; note?: string }): Promise<NairaResult> {
  const denied = await nairaLimited("draft", actor.userId);
  if (denied) return denied;
  const me = oid(actor.userId);
  const existing = await existingDraft(me, input.idempotencyKey);
  if (existing) return { ok: true, op: await toNairaView(me, existing), reused: true };
  // Phase A-1: kill switches and frozen accounts.
  const blocked = await moneyBlock(me, "naira_transfers");
  if (blocked) return failNaira(blocked.code, blocked.message);
  const checks = await reviewChecks(actor, input.amount, 0);
  if (!checks.ok) return checks;
  const found = await nairaRecipient(actor, input.username);
  if (!found.ok) return found;
  const to = oid(found.recipient.userId);
  const room = await roomFor(to, input.amount);
  if (room) return room;
  return createDraftOp(me, input.idempotencyKey, {
    kind: "transfer",
    amount: input.amount,
    fee: 0,
    counterpartyUserId: to,
    note: input.note?.trim() || null,
  });
}

/** An incoming transfer may not push the recipient past their tier's balance cap. */
async function roomFor(recipient: Types.ObjectId, amount: number): Promise<NairaFailure | null> {
  const status = await kycStatus(recipient);
  const cap = TIER_LIMITS[status.tier].maxBalance;
  if (cap === null) return null;
  const balance = await userBalance(recipient);
  return balance + amount > cap ? failNaira("limit_balance", "They can't receive that much right now: it would go over the balance limit of their verification tier.") : null;
}

export interface BankResolution {
  bankCode: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
  ownName: boolean;
}

export async function resolveBankAccount(actor: KeyActor, bankCode: string, accountNumber: string): Promise<{ ok: true; account: BankResolution } | NairaFailure> {
  const denied = await nairaLimited("resolve", actor.userId);
  if (denied) return denied;
  const access = await nairaAccess(actor);
  if (access) return access;
  return resolveAndMatch(actor.userId, bankCode, accountNumber);
}

async function resolveAndMatch(userId: string, bankCode: string, accountNumber: string): Promise<{ ok: true; account: BankResolution } | NairaFailure> {
  const provider = accountsProvider();
  try {
    const banks = await provider.banks();
    const bank = banks.find((b) => b.code === bankCode);
    if (!bank) return failNaira("bad_input", "Pick a bank from the list.");
    const resolved = await provider.resolveAccount(bankCode, accountNumber);
    if (!resolved) return failNaira("account_not_found");
    const status = await kycStatus(userId);
    const own = [status.legalName, status.profileName].filter((n): n is string => Boolean(n)).some((n) => namesMatch(n, resolved.accountName));
    return { ok: true, account: { bankCode, bankName: bank.name, accountNumber, accountName: resolved.accountName, ownName: own } };
  } catch (err) {
    if (err instanceof ProviderUnavailableError) return failNaira("provider_unavailable");
    if (err instanceof ProviderRejectedError) return failNaira("provider_rejected", `${provider.info.label} couldn't check that account: ${err.message}`);
    throw err;
  }
}

export async function draftPayout(actor: KeyActor, input: { idempotencyKey: string; bankCode: string; accountNumber: string; amount: number; note?: string }): Promise<NairaResult> {
  const denied = await nairaLimited("draft", actor.userId);
  if (denied) return denied;
  const me = oid(actor.userId);
  const existing = await existingDraft(me, input.idempotencyKey);
  if (existing) return { ok: true, op: await toNairaView(me, existing), reused: true };
  const blocked = await moneyBlock(me, "naira_transfers");
  if (blocked) return failNaira(blocked.code, blocked.message);
  const provider = accountsProvider();
  if (!provider.payoutsReady()) return failNaira("payouts_not_ready");
  const fee = bankPayoutFee(input.amount);
  const checks = await reviewChecks(actor, input.amount, fee);
  if (!checks.ok) return checks;
  const resolved = await resolveAndMatch(actor.userId, input.bankCode, input.accountNumber);
  if (!resolved.ok) return resolved;
  // Name match: at Tier 1, bank payouts only go to accounts in your own name.
  if (!resolved.account.ownName && checks.tier < 2) {
    return failNaira("not_own_name", `That account is in the name ${resolved.account.accountName}. At Tier 1 you can only send to bank accounts in your own name. Verify your identity (Tier 2) to send to others.`);
  }
  return createDraftOp(me, input.idempotencyKey, {
    kind: "payout",
    amount: input.amount,
    fee,
    bank: resolved.account,
    note: input.note?.trim() || null,
    provider: provider.info.name,
  });
}

async function createDraftOp(me: Types.ObjectId, idempotencyKey: string, fields: Partial<INairaOperation> & Pick<INairaOperation, "kind" | "amount" | "fee">): Promise<NairaResult> {
  const _id = new Types.ObjectId();
  const draft = { _id, userId: me, idempotencyKey, status: "draft" as const, provider: fields.provider ?? accountsProvider().info.name, expiresAt: draftExpiry(), ...fields };
  const intentHash = nairaIntentHash({ ...draft, counterpartyUserId: draft.counterpartyUserId ?? null, bank: draft.bank ?? null, trade: draft.trade ?? null });
  try {
    const op = await NairaOperation.create({ ...draft, intentHash });
    return { ok: true, op: await toNairaView(me, op) };
  } catch (err) {
    if ((err as { code?: number }).code === 11000) {
      const again = await existingDraft(me, idempotencyKey);
      if (again) return { ok: true, op: await toNairaView(me, again), reused: true };
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// One operation: view, cancel

export async function getNairaOp(actor: KeyActor, opId: string): Promise<NairaResult> {
  const denied = await nairaLimited("read", actor.userId);
  if (denied) return denied;
  const access = await nairaAccess(actor);
  if (access) return access;
  if (!Types.ObjectId.isValid(opId)) return failNaira("not_found");
  await connectToDatabase();
  const me = oid(actor.userId);
  let op: INairaOperation | null = await NairaOperation.findOne({ _id: oid(opId), $or: [{ userId: me }, { counterpartyUserId: me, kind: "transfer", status: "completed" }] });
  if (!op) return failNaira("not_found");
  if (op.userId.equals(me)) op = await refreshOp(op);
  return { ok: true, op: await toNairaView(me, op) };
}

/** Checks a moving operation with its provider or network (lazy, like crypto sends). */
export async function refreshOp(op: INairaOperation, opts: { force?: boolean } = {}): Promise<INairaOperation> {
  if (op.kind === "payout" && op.status === "processing") return refreshPayout(op, opts);
  if (op.kind === "buy" || op.kind === "sell") {
    const { refreshTradeOp } = await import("@/server/beryva/naira/trade.service");
    return refreshTradeOp(op);
  }
  return op;
}

export async function cancelNairaOp(actor: KeyActor, opId: string): Promise<{ ok: true } | NairaFailure> {
  const denied = await nairaLimited("draft", actor.userId);
  if (denied) return denied;
  if (!Types.ObjectId.isValid(opId)) return failNaira("not_found");
  await connectToDatabase();
  const res = await NairaOperation.updateOne({ _id: oid(opId), userId: oid(actor.userId), status: "draft" }, { $set: { status: "cancelled" } });
  if (res.modifiedCount === 0) return failNaira("not_draft");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Confirm (after the Beryva lock check)

export async function confirmNairaOp(actor: KeyActor, opId: string): Promise<NairaResult> {
  const denied = await nairaLimited("confirm", actor.userId);
  if (denied) return denied;
  const access = await nairaAccess(actor);
  if (access) return access;
  if (!Types.ObjectId.isValid(opId)) return failNaira("not_found");
  await connectToDatabase();
  const me = oid(actor.userId);
  const op = await NairaOperation.findOne({ _id: oid(opId), userId: me });
  if (!op || !["transfer", "payout", "buy"].includes(op.kind)) return failNaira("not_found");
  // A repeat of a confirm that already went through answers with the operation.
  if (op.status !== "draft") return op.status === "cancelled" ? failNaira("not_draft") : { ok: true, op: await toNairaView(me, op), reused: true };
  if (!op.expiresAt || op.expiresAt.getTime() <= Date.now()) return failNaira(op.kind === "buy" ? "quote_expired" : "expired");
  // Phase A-1: checked again at confirm, so a switch turned on after the review still stops it.
  const blocked = await moneyBlock(me, op.kind === "buy" ? "trades" : "naira_transfers");
  if (blocked) return failNaira(blocked.code, blocked.message);

  if (!(await consumeNairaApproval(actor, op))) {
    await auditNaira({ userId: me, action: "naira_refused", context: actor.context, opId: op._id, amount: op.amount, detail: `${op.kind}: no lock approval` });
    return failNaira("approval_required");
  }
  // Claim it: only one confirm moves a draft on.
  const claimed = await NairaOperation.findOneAndUpdate({ _id: op._id, status: "draft", intentHash: op.intentHash }, { $set: { status: "confirming", sessionId: oid(actor.sessionId) } }, { new: true });
  if (!claimed) {
    const current = await NairaOperation.findById(op._id);
    return current && current.status !== "cancelled" ? { ok: true, op: await toNairaView(me, current), reused: true } : failNaira("not_draft");
  }

  if (claimed.kind === "buy") {
    const { executeBuy } = await import("@/server/beryva/naira/trade.service");
    return executeBuy(actor, claimed);
  }
  const status = await kycStatus(actor.userId);
  const check = async () => {
    const refused = await outflowRefusal({ userId: me, tier: status.tier, amount: claimed.amount, sessionId: actor.sessionId, excludeId: claimed._id });
    return refused ? { code: refused.code, message: refused.message } : null;
  };

  if (claimed.kind === "transfer") {
    const to = claimed.counterpartyUserId!;
    const room = await roomFor(to, claimed.amount);
    if (room) return failOp(actor, claimed, "limit_balance", room.message);
    const posted = await postJournal({
      idempotencyKey: `op:${claimed._id}`,
      kind: "transfer",
      lines: [{ debit: LEDGER.user(me), credit: LEDGER.user(to), amount: claimed.amount }],
      opId: claimed._id,
      memo: claimed.note ?? undefined,
      check,
    });
    if (!posted.ok) return postingFailed(actor, claimed, posted);
    const done = (await NairaOperation.findOneAndUpdate({ _id: claimed._id, status: "confirming" }, { $set: { status: "completed", completedAt: new Date() } }, { new: true })) ?? claimed;
    await auditNaira({ userId: me, action: "naira_transfer", context: actor.context, opId: done._id, amount: done.amount, detail: `to user ${to.toString()}` });
    const recipient = await User.findById(to).select("username").lean();
    await notifyNaira(done, "naira_sent", me, recipient ? `@${recipient.username}` : "");
    await notifyNaira(done, "naira_received_from", to);
    return { ok: true, op: await toNairaView(me, done) };
  }

  // A bank payout: the money and the fee go "in flight", then to the provider.
  const posted = await postJournal({
    idempotencyKey: `op:${claimed._id}`,
    kind: "payout",
    lines: [
      { debit: LEDGER.user(me), credit: LEDGER.payoutsInFlight, amount: claimed.amount },
      { debit: LEDGER.user(me), credit: LEDGER.fees, amount: claimed.fee },
    ],
    opId: claimed._id,
    check,
  });
  if (!posted.ok) return postingFailed(actor, claimed, posted);
  const processing = (await NairaOperation.findOneAndUpdate({ _id: claimed._id, status: "confirming" }, { $set: { status: "processing", providerRef: claimed._id.toString(), submittedAt: new Date(), lastCheckedAt: new Date() } }, { new: true })) ?? claimed;
  await auditNaira({ userId: me, action: "naira_payout", context: actor.context, opId: processing._id, amount: processing.amount, detail: `to ${processing.bank!.bankName} ••${processing.bank!.accountNumber.slice(-4)}${processing.bank!.ownName ? "" : " (not own name)"}` });

  const provider = accountsProvider();
  let answer: { status: PayoutStatus; reason?: string | null };
  try {
    answer = await provider.payout({
      reference: processing._id.toString(),
      amount: processing.amount,
      bankCode: processing.bank!.bankCode,
      accountNumber: processing.bank!.accountNumber,
      accountName: processing.bank!.accountName,
      narration: (processing.note || "BitKorra transfer").slice(0, 100),
    });
  } catch (err) {
    // No answer: it may or may not have reached the provider. Its status is asked for later (same reference, never paid twice).
    if (err instanceof ProviderUnavailableError) answer = { status: "unknown" };
    else if (err instanceof ProviderRejectedError) answer = { status: "failed", reason: err.code ?? "rejected" };
    else throw err;
  }
  const settled = await settlePayout(processing, answer.status);
  return { ok: true, op: await toNairaView(me, settled) };
}

async function failOp(actor: KeyActor, op: INairaOperation, reason: string, message: string): Promise<NairaFailure> {
  await NairaOperation.updateOne({ _id: op._id, status: "confirming" }, { $set: { status: "failed", failureReason: reason } });
  await auditNaira({ userId: op.userId, action: "naira_refused", context: actor.context, opId: op._id, amount: op.amount, detail: `${op.kind}: ${reason}` });
  return failNaira(reason as NairaReason, message);
}

async function postingFailed(actor: KeyActor, op: INairaOperation, posted: Exclude<Awaited<ReturnType<typeof postJournal>>, { ok: true }>): Promise<NairaFailure> {
  if (posted.reason === "refused") return failOp(actor, op, posted.code, posted.message);
  if (posted.reason === "insufficient") return failOp(actor, op, "insufficient", "That's more than your naira balance now. Nothing moved.");
  // Busy or invalid: nothing was posted, so the review can be tried again.
  await NairaOperation.updateOne({ _id: op._id, status: "confirming" }, { $set: { status: "failed", failureReason: posted.reason } });
  return failNaira("busy");
}

// ---------------------------------------------------------------------------
// Payout settlement

/**
 * Applies the provider's answer to a processing payout, once (atomic
 * status changes; the journals have their own idempotency keys):
 * success settles it, failed or reversed puts the money and the fee back,
 * pending or unknown leaves it for a later check.
 */
export async function settlePayout(op: INairaOperation, status: PayoutStatus): Promise<INairaOperation> {
  await connectToDatabase();
  const provider = op.provider;
  if (status === "success" && op.status === "processing") {
    await postJournal({ idempotencyKey: `op:${op._id}:settled`, kind: "payout_settled", lines: [{ debit: LEDGER.payoutsInFlight, credit: LEDGER.bank(provider), amount: op.amount }], opId: op._id });
    const done = await NairaOperation.findOneAndUpdate({ _id: op._id, status: "processing" }, { $set: { status: "completed", completedAt: new Date() } }, { new: true });
    if (!done) return (await NairaOperation.findById(op._id)) ?? op;
    await auditNaira({ userId: done.userId, action: "naira_payout_settled", context: SYSTEM_CONTEXT, opId: done._id, amount: done.amount, detail: provider });
    await notifyNaira(done, "naira_payout_done");
    return done;
  }
  if ((status === "failed" || status === "reversed") && op.status === "processing") {
    await postJournal({
      idempotencyKey: `op:${op._id}:reversed`,
      kind: "payout_reversed",
      lines: [
        { debit: LEDGER.payoutsInFlight, credit: LEDGER.user(op.userId), amount: op.amount },
        { debit: LEDGER.fees, credit: LEDGER.user(op.userId), amount: op.fee },
      ],
      opId: op._id,
    });
    const failed = await NairaOperation.findOneAndUpdate({ _id: op._id, status: "processing" }, { $set: { status: "failed", failureReason: status === "reversed" ? "reversed" : "bank_failed" } }, { new: true });
    if (!failed) return (await NairaOperation.findById(op._id)) ?? op;
    await auditNaira({ userId: failed.userId, action: "naira_payout_failed", context: SYSTEM_CONTEXT, opId: failed._id, amount: failed.amount, detail: `${provider} ${status}` });
    await notifyNaira(failed, "naira_payout_failed");
    return failed;
  }
  // Sent back by the bank after it had gone through: the money returns to the provider wallet and the balance.
  if (status === "reversed" && op.status === "completed") {
    await postJournal({
      idempotencyKey: `op:${op._id}:returned`,
      kind: "payout_reversed",
      lines: [
        { debit: LEDGER.bank(provider), credit: LEDGER.user(op.userId), amount: op.amount },
        { debit: LEDGER.fees, credit: LEDGER.user(op.userId), amount: op.fee },
      ],
      opId: op._id,
    });
    const back = await NairaOperation.findOneAndUpdate({ _id: op._id, status: "completed" }, { $set: { status: "failed", failureReason: "reversed" } }, { new: true });
    if (back) {
      await auditNaira({ userId: back.userId, action: "naira_payout_failed", context: SYSTEM_CONTEXT, opId: back._id, amount: back.amount, detail: `${provider} reversed after success` });
      await notifyNaira(back, "naira_payout_failed");
      return back;
    }
  }
  return op;
}

/** A payout the provider never heard of this long after it was sent didn't reach it: it's put back. */
const NOT_FOUND_AFTER_MINUTES = 10;

export async function refreshPayout(op: INairaOperation, opts: { force?: boolean } = {}): Promise<INairaOperation> {
  if (op.status !== "processing") return op;
  const due = new Date(Date.now() - (opts.force ? 0 : NAIRA_STATUS_CHECK_SECONDS * 1000));
  const claimed = await NairaOperation.findOneAndUpdate({ _id: op._id, status: "processing", $or: [{ lastCheckedAt: null }, { lastCheckedAt: { $lte: due } }] }, { $set: { lastCheckedAt: new Date() } }, { new: true });
  if (!claimed) return (await NairaOperation.findById(op._id)) ?? op;
  const provider = accountsProvider();
  if (provider.info.name !== claimed.provider) return claimed;
  try {
    const answer = await provider.payoutStatus(claimed._id.toString());
    if (answer.status === "unknown" && answer.reason === "not_found" && Date.now() - (claimed.submittedAt ?? claimed.createdAt).getTime() > NOT_FOUND_AFTER_MINUTES * 60_000) {
      const failed = await settlePayout(claimed, "failed");
      await NairaOperation.updateOne({ _id: failed._id, status: "failed" }, { $set: { failureReason: "not_found" } });
      return (await NairaOperation.findById(failed._id)) ?? failed;
    }
    return settlePayout(claimed, answer.status);
  } catch (err) {
    if (err instanceof ProviderUnavailableError || err instanceof ProviderRejectedError) return claimed;
    throw err;
  }
}

/** The banks a payout can go to (from the provider, cached by it). */
export async function listBanks(actor: KeyActor): Promise<{ ok: true; banks: { code: string; name: string }[] } | NairaFailure> {
  const denied = await nairaLimited("banks", actor.userId);
  if (denied) return denied;
  const access = await nairaAccess(actor);
  if (access) return access;
  try {
    return { ok: true, banks: await accountsProvider().banks() };
  } catch (err) {
    if (err instanceof ProviderUnavailableError || err instanceof ProviderRejectedError) return failNaira("provider_unavailable");
    throw err;
  }
}
