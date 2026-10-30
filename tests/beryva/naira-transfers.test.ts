import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { mnemonicToEntropy } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { User } from "@/models/User";
import { Notification } from "@/models/Misc";
import { Block } from "@/models/Relationship";
import { BeryvaApproval } from "@/models/beryva/BeryvaApproval";
import { NairaJournal } from "@/models/beryva/naira/NairaJournal";
import { NairaOperation } from "@/models/beryva/naira/NairaOperation";
import { NairaKyc } from "@/models/beryva/naira/NairaKyc";
import { NairaAccount } from "@/models/beryva/naira/NairaAccount";
import { WalletAuditLog } from "@/models/beryva/WalletAuditLog";
import { setNairaProvidersForTests } from "@/server/beryva/naira/providers";
import { simulatedBank } from "@/server/beryva/naira/providers/simulated";
import { openNairaAccount, nairaSummary } from "@/server/beryva/naira/account.service";
import { kycStatus, submitAddress, submitIdentity } from "@/server/beryva/naira/kyc.service";
import { confirmNairaOp, draftPayout, draftTransfer, getNairaOp, lookupNairaRecipient, resolveBankAccount, settlePayout } from "@/server/beryva/naira/transfer.service";
import { LEDGER, balanceOf, userBalance } from "@/server/beryva/naira/ledger";
import { reconcile } from "@/server/beryva/naira/reconcile.service";
import { ingestWebhook } from "@/server/beryva/naira/webhook.service";
import { listHistory } from "@/server/beryva/send/history.service";
import { setSendByUsername } from "@/server/beryva/send/recipients";
import { lockSession } from "@/server/beryva/lock/lock.service";
import { confirmWithLock, nairaUser, sha, useSimulatedNaira } from "@/tests/helpers/naira";
import { walletUser } from "@/tests/helpers/beryva-browser";
import { FakeNetworks } from "@/tests/helpers/fake-chains";
import { setSendChainsForTests } from "@/server/beryva/send/chains";

// Phase I-7: KYC tiers, naira transfers to Beryva users and to banks, the
// Beryva lock bound to each one, limits and fraud checks, payouts settling
// and reversing, and the shared history.

const phrase = (p: string) => mnemonicToEntropy(p, wordlist);
const JUNK = () => phrase("test test test test test test test test test test test junk");
const ABANDON = () => phrase("abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about");
const LEGAL = () => phrase("legal winner thank year wave sausage worth useful legal winner thank yellow");
const key = () => randomUUID().replace(/-/g, "");
const N = (naira: number) => naira * 100;

beforeAll(async () => {
  await Promise.all([NairaJournal.createIndexes(), NairaOperation.createIndexes(), NairaKyc.createIndexes(), NairaAccount.createIndexes(), BeryvaApproval.createIndexes(), Notification.createIndexes()]);
});

beforeEach(() => {
  vi.stubEnv("BERYVA_ENABLED", "true");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://beryl.example");
  // In-memory test networks: nothing here may reach a real network.
  setSendChainsForTests(new FakeNetworks().chains());
  useSimulatedNaira();
});

afterEach(() => {
  setSendChainsForTests(null);
  setNairaProvidersForTests(null);
  vi.unstubAllEnvs();
});

describe("KYC tiers", () => {
  it("Tier 0 can't get a naira account; a verified phone makes Tier 1", async () => {
    const ctx = await nairaUser(JUNK(), { tier: 0 });
    expect(await openNairaAccount(ctx.actor)).toMatchObject({ ok: false, reason: "tier_required" });
    await User.updateOne({ _id: ctx.user._id }, { $set: { phoneVerified: true } });
    expect((await kycStatus(ctx.userId)).tier).toBe(1);
    const acc = await openNairaAccount(ctx.actor);
    expect(acc).toMatchObject({ ok: true, account: { bankName: "BitKorra Simulated Bank" } });
    // Asking again returns the same account.
    const again = await openNairaAccount(ctx.actor);
    expect(again.ok && acc.ok && again.account.accountNumber === acc.account.accountNumber).toBe(true);
    expect(await NairaAccount.countDocuments({ userId: ctx.user._id })).toBe(1);
  });

  it("Tier 2 keeps only the last 4 digits and the provider's reference, never the number or birthday", async () => {
    const ctx = await nairaUser(JUNK(), { tier: 1 });
    const r = await submitIdentity(ctx.actor, { method: "nin", number: "70123456789", firstName: "ada", lastName: "obi", dateOfBirth: "1990-05-01", selfieSha256: sha("me") });
    expect(r).toMatchObject({ ok: true, kyc: { tier: 2, tier2: { method: "nin", last4: "6789", legalName: "Ada Obi" } } });
    const doc = await NairaKyc.findOne({ userId: ctx.user._id }).lean();
    const json = JSON.stringify(doc);
    expect(json).not.toContain("70123456789");
    expect(json).not.toContain("1990-05-01");
    expect(doc!.tier2!.providerRef).toMatch(/^simkyc_/);
    const logs = JSON.stringify(await WalletAuditLog.find({ userId: ctx.user._id }).lean());
    expect(logs).not.toContain("70123456789");
    expect(logs).toContain("ending 6789");
  });

  it("refuses a mismatched or unknown number, the under-18s, and Tier 3 before Tier 2", async () => {
    const ctx = await nairaUser(JUNK(), { tier: 1 });
    const base = { method: "bvn" as const, firstName: "Ada", lastName: "Obi", dateOfBirth: "1990-05-01", selfieSha256: sha("me") };
    expect(await submitAddress(ctx.actor, { line1: "1 Marina Road", city: "Lagos", state: "Lagos", documentSha256: sha("x") })).toMatchObject({ ok: false, reason: "kyc_order" });
    expect(await submitIdentity(ctx.actor, { ...base, number: "22212340000" })).toMatchObject({ ok: false, reason: "kyc_failed", message: expect.stringContaining("doesn't match") });
    expect(await submitIdentity(ctx.actor, { ...base, number: "22212349999" })).toMatchObject({ ok: false, reason: "kyc_failed", message: expect.stringContaining("wasn't found") });
    const young = new Date(Date.now() - 17 * 365 * 86_400_000).toISOString().slice(0, 10);
    expect(await submitIdentity(ctx.actor, { ...base, number: "22212345678", dateOfBirth: young })).toMatchObject({ ok: false, reason: "kyc_failed", message: expect.stringContaining("18") });
    expect((await NairaKyc.findOne({ userId: ctx.user._id }).lean())!.failedChecks).toBe(2);
    expect(await WalletAuditLog.countDocuments({ userId: ctx.user._id, action: "naira_kyc_failed" })).toBe(2);
    expect((await kycStatus(ctx.userId)).tier).toBe(1);
  });

  it("Tier 2 needs a verified phone first, and Tier 3 follows Tier 2", async () => {
    const ctx = await nairaUser(JUNK(), { tier: 0 });
    expect(await submitIdentity(ctx.actor, { method: "bvn", number: "22212345678", firstName: "Ada", lastName: "Obi", dateOfBirth: "1990-05-01", selfieSha256: sha("me") })).toMatchObject({ ok: false, reason: "kyc_order" });
    const t3 = await nairaUser(ABANDON(), { tier: 3 });
    expect((await kycStatus(t3.userId)).tier).toBe(3);
  });
});

describe("transfers to BitKorra users", () => {
  it("reviews, needs the BitKorra lock for exactly this transfer, then moves the naira instantly and for free", async () => {
    const alice = await nairaUser(JUNK(), { deposit: N(20_000) });
    const bob = await nairaUser(ABANDON());
    const d = await draftTransfer(alice.actor, { idempotencyKey: key(), username: bob.user.username, amount: N(5_000), note: "Lunch" });
    if (!d.ok) throw new Error(d.message);
    expect(d.op).toMatchObject({ kind: "transfer", status: "draft", amount: N(5_000), fee: 0, counterparty: { userId: bob.userId }, title: expect.stringContaining("To ") });
    // A stolen session without the lock can't confirm it.
    expect(await confirmNairaOp(alice.actor, d.op.opId)).toMatchObject({ ok: false, reason: "approval_required" });
    expect(await userBalance(alice.user._id)).toBe(N(20_000));

    const done = await confirmWithLock(alice, d.op);
    expect(done).toMatchObject({ ok: true, op: { status: "completed" } });
    expect(await userBalance(alice.user._id)).toBe(N(15_000));
    expect(await userBalance(bob.user._id)).toBe(N(5_000));
    // Confirming again moves nothing more.
    expect(await confirmNairaOp(alice.actor, d.op.opId)).toMatchObject({ ok: true, reused: true });
    expect(await NairaJournal.countDocuments({ kind: "transfer" })).toBe(1);
    // Bob sees it as incoming, with Alice's name; both are notified.
    const seen = await getNairaOp(bob.actor, d.op.opId);
    expect(seen).toMatchObject({ ok: true, op: { direction: "in", counterparty: { userId: alice.userId }, fee: 0 } });
    expect(await Notification.countDocuments({ userId: bob.user._id, detail: { $regex: /^naira_received_from/ } })).toBe(1);
    expect(await Notification.countDocuments({ userId: alice.user._id, detail: { $regex: /^naira_sent/ } })).toBe(1);
    expect(await WalletAuditLog.countDocuments({ userId: alice.user._id, action: { $in: ["naira_approved", "naira_transfer"] } })).toBe(2);
  });

  it("a lock check for one transfer can't confirm another", async () => {
    const alice = await nairaUser(JUNK(), { deposit: N(20_000) });
    const bob = await nairaUser(ABANDON());
    const small = await draftTransfer(alice.actor, { idempotencyKey: key(), username: bob.user.username, amount: N(100) });
    const big = await draftTransfer(alice.actor, { idempotencyKey: key(), username: bob.user.username, amount: N(15_000) });
    if (!small.ok || !big.ok) throw new Error("drafts");
    // The PIN check covers the small one's intent; it's then tried on the big one.
    expect(await alice.browser.confirmWithPin("482913", small.op.opId, small.op.intentHash!)).toMatchObject({ ok: true });
    expect(await confirmNairaOp(alice.actor, big.op.opId)).toMatchObject({ ok: false, reason: "approval_required" });
    // A proof over the wrong intent is refused outright.
    expect(await alice.browser.confirmWithPin("482913", big.op.opId, big.op.intentHash!, { proofHash: small.op.intentHash! })).toMatchObject({ ok: false });
    expect(await userBalance(alice.user._id)).toBe(N(20_000));
  });

  it("the same idempotency key returns the same review", async () => {
    const alice = await nairaUser(JUNK(), { deposit: N(1_000) });
    const bob = await nairaUser(ABANDON());
    const k = key();
    const a = await draftTransfer(alice.actor, { idempotencyKey: k, username: bob.user.username, amount: N(100) });
    const b = await draftTransfer(alice.actor, { idempotencyKey: k, username: bob.user.username, amount: N(900) });
    expect(a.ok && b.ok && a.op.opId === b.op.opId && b.reused).toBe(true);
  });

  it("finds recipients only by the same privacy rules as crypto, and only when they can receive naira", async () => {
    const alice = await nairaUser(JUNK(), { deposit: N(1_000) });
    const bob = await nairaUser(ABANDON());
    const carol = await walletUser(LEGAL());
    expect(await lookupNairaRecipient(alice.actor, `@${bob.user.username}`)).toMatchObject({ ok: true, recipient: { userId: bob.userId } });
    expect(await lookupNairaRecipient(alice.actor, carol.user.username)).toMatchObject({ ok: false, reason: "recipient_not_ready" });
    expect(await lookupNairaRecipient(alice.actor, alice.user.username)).toMatchObject({ ok: false, reason: "self" });
    expect(await lookupNairaRecipient(alice.actor, "nobody_here")).toMatchObject({ ok: false, reason: "recipient_not_found" });
    await setSendByUsername(bob.actor, false);
    expect(await lookupNairaRecipient(alice.actor, bob.user.username)).toMatchObject({ ok: false, reason: "recipient_not_found" });
    await setSendByUsername(bob.actor, true);
    await Block.create({ blockerId: bob.user._id, blockedId: alice.user._id });
    expect(await lookupNairaRecipient(alice.actor, bob.user.username)).toMatchObject({ ok: false, reason: "recipient_not_found" });
  });

  it("enforces the balance, per-transfer and daily limits, and the recipient's balance cap", async () => {
    const alice = await nairaUser(JUNK(), { deposit: N(200_000) });
    const bob = await nairaUser(ABANDON(), { deposit: N(290_000) });
    expect(await draftTransfer(alice.actor, { idempotencyKey: key(), username: bob.user.username, amount: N(250_000) })).toMatchObject({ ok: false, reason: "insufficient" });
    expect(await draftTransfer(alice.actor, { idempotencyKey: key(), username: bob.user.username, amount: N(60_000) })).toMatchObject({ ok: false, reason: "limit_per_transfer" });
    // Bob is Tier 1 (₦300,000 cap): ₦20,000 more would go over.
    expect(await draftTransfer(alice.actor, { idempotencyKey: key(), username: bob.user.username, amount: N(20_000) })).toMatchObject({ ok: false, reason: "limit_balance" });
    const carol = await nairaUser(LEGAL());
    for (const amount of [N(30_000), N(20_000)]) {
      const d = await draftTransfer(alice.actor, { idempotencyKey: key(), username: carol.user.username, amount });
      if (!d.ok) throw new Error(d.message);
      expect(await confirmWithLock(alice, d.op)).toMatchObject({ ok: true });
    }
    // Tier 1: ₦50,000 a day, now used up.
    expect(await draftTransfer(alice.actor, { idempotencyKey: key(), username: carol.user.username, amount: N(100) })).toMatchObject({ ok: false, reason: "limit_daily" });
  });

  it("two confirms at once can't both slip under the daily limit", async () => {
    const alice = await nairaUser(JUNK(), { deposit: N(200_000) });
    const bob = await nairaUser(ABANDON());
    const drafts = [];
    for (let i = 0; i < 2; i++) {
      const d = await draftTransfer(alice.actor, { idempotencyKey: key(), username: bob.user.username, amount: N(30_000) });
      if (!d.ok) throw new Error(d.message);
      expect(await alice.browser.confirmWithPin("482913", d.op.opId, d.op.intentHash!)).toMatchObject({ ok: true });
      drafts.push(d.op);
    }
    const results = await Promise.all(drafts.map((d) => confirmNairaOp(alice.actor, d.opId)));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toMatchObject({ ok: false, reason: "limit_daily" });
    expect(await userBalance(bob.user._id)).toBe(N(30_000));
  });

  it("velocity: at most 10 naira movements an hour", async () => {
    const alice = await nairaUser(JUNK(), { deposit: N(10_000) });
    const bob = await nairaUser(ABANDON());
    for (let i = 0; i < 10; i++) {
      const d = await draftTransfer(alice.actor, { idempotencyKey: key(), username: bob.user.username, amount: N(100) });
      if (!d.ok) throw new Error(d.message);
      expect(await confirmWithLock(alice, d.op)).toMatchObject({ ok: true });
    }
    expect(await draftTransfer(alice.actor, { idempotencyKey: key(), username: bob.user.username, amount: N(100) })).toMatchObject({ ok: false, reason: "velocity" });
  });

  it("a device signed in under 24 hours ago can't move ₦100,000 or more at once", async () => {
    const alice = await nairaUser(JUNK(), { tier: 2, deposit: N(300_000), sessionAgeHours: 2 });
    const bob = await nairaUser(ABANDON(), { tier: 2 });
    expect(await draftTransfer(alice.actor, { idempotencyKey: key(), username: bob.user.username, amount: N(100_000) })).toMatchObject({ ok: false, reason: "new_device" });
    expect(await draftTransfer(alice.actor, { idempotencyKey: key(), username: bob.user.username, amount: N(99_000) })).toMatchObject({ ok: true });
  });

  it("a locked BitKorra can't see or move naira", async () => {
    const alice = await nairaUser(JUNK(), { deposit: N(1_000) });
    await lockSession(alice.userId, alice.sessionId);
    expect(await nairaSummary(alice.actor)).toMatchObject({ ok: false, reason: "locked" });
    expect(await draftTransfer(alice.actor, { idempotencyKey: key(), username: "x_user", amount: N(100) })).toMatchObject({ ok: false, reason: "locked" });
  });
});

describe("bank payouts", () => {
  it("looks up the name first, shows the fee, and at Tier 1 only pays accounts in your own name", async () => {
    const alice = await nairaUser(JUNK(), { deposit: N(20_000) });
    await User.updateOne({ _id: alice.user._id }, { $set: { name: "Adaeze Okafor" } });
    // Account ending 1 belongs to ADAEZE OKAFOR in the simulator; ending 2 to TUNDE BAKARE; ending 0 doesn't exist.
    expect(await resolveBankAccount(alice.actor, "058", "0123456781")).toMatchObject({ ok: true, account: { accountName: "ADAEZE OKAFOR", ownName: true, bankName: "Guaranty Trust Bank" } });
    expect(await resolveBankAccount(alice.actor, "058", "0123456780")).toMatchObject({ ok: false, reason: "account_not_found" });
    expect(await draftPayout(alice.actor, { idempotencyKey: key(), bankCode: "058", accountNumber: "0123456782", amount: N(1_000) })).toMatchObject({ ok: false, reason: "not_own_name" });
    const d = await draftPayout(alice.actor, { idempotencyKey: key(), bankCode: "058", accountNumber: "0123456781", amount: N(10_000) });
    expect(d).toMatchObject({ ok: true, op: { kind: "payout", fee: N(25), total: N(10_025), bank: { accountName: "ADAEZE OKAFOR", ownName: true } } });
  });

  it("a successful payout moves the money to the bank and keeps the fee", async () => {
    const alice = await nairaUser(JUNK(), { deposit: N(20_000) });
    await User.updateOne({ _id: alice.user._id }, { $set: { name: "Adaeze Okafor" } });
    const d = await draftPayout(alice.actor, { idempotencyKey: key(), bankCode: "058", accountNumber: "0123456781", amount: N(10_000), note: "Rent" });
    if (!d.ok) throw new Error(d.message);
    expect(await confirmWithLock(alice, d.op)).toMatchObject({ ok: true, op: { status: "completed" } });
    expect(await userBalance(alice.user._id)).toBe(N(20_000 - 10_025));
    expect(await balanceOf(LEDGER.payoutsInFlight)).toBe(0);
    expect(await balanceOf(LEDGER.fees)).toBe(N(25));
    expect(await balanceOf(LEDGER.bank("simulated"))).toBe(N(10_000));
    expect((await reconcile("test")).ok).toBe(true);
  });

  it("a failed payout puts the money and the fee back", async () => {
    const alice = await nairaUser(JUNK(), { tier: 2, deposit: N(20_000) });
    const d = await draftPayout(alice.actor, { idempotencyKey: key(), bankCode: "058", accountNumber: "0123456789", amount: N(10_000) });
    if (!d.ok) throw new Error(d.message);
    expect(d.op.bank?.ownName).toBe(false);
    const r = await confirmWithLock(alice, d.op);
    expect(r).toMatchObject({ ok: true, op: { status: "failed", failure: expect.stringContaining("back in your naira balance") } });
    expect(await userBalance(alice.user._id)).toBe(N(20_000));
    expect(await balanceOf(LEDGER.fees)).toBe(0);
    expect(await Notification.countDocuments({ userId: alice.user._id, detail: { $regex: /^naira_payout_failed/ } })).toBe(1);
    expect((await reconcile("test")).ok).toBe(true);
  });

  it("a pending payout stays in flight until the provider's webhook settles it, once", async () => {
    const alice = await nairaUser(JUNK(), { tier: 2, deposit: N(20_000) });
    const d = await draftPayout(alice.actor, { idempotencyKey: key(), bankCode: "044", accountNumber: "0123456788", amount: N(5_000) });
    if (!d.ok) throw new Error(d.message);
    expect(await confirmWithLock(alice, d.op)).toMatchObject({ ok: true, op: { status: "processing" } });
    expect(await balanceOf(LEDGER.payoutsInFlight)).toBe(N(5_000));
    const run = await reconcile("test");
    expect(run.ok).toBe(true);
    expect(run.ledger.payoutsInFlight).toEqual({ ledger: N(5_000), operations: N(5_000) });
    // The simulator's signed payout webhook (Monnify's shape).
    const { signSimulated, simulatorSecret } = await import("@/server/beryva/naira/providers/simulated");
    const body = JSON.stringify({ eventType: "SUCCESSFUL_DISBURSEMENT", eventData: { reference: d.op.opId, status: "SUCCESS" } });
    const headers = new Headers({ "monnify-signature": signSimulated(body, simulatorSecret()!) });
    expect(await ingestWebhook(simulatedBank(), body, headers)).toEqual({ status: 200, result: "completed" });
    expect(await ingestWebhook(simulatedBank(), body, headers)).toEqual({ status: 200, result: "duplicate" });
    expect(await balanceOf(LEDGER.payoutsInFlight)).toBe(0);
    expect(await NairaJournal.countDocuments({ kind: "payout_settled" })).toBe(1);
  });

  it("a payout the bank sends back after it went through returns to the balance", async () => {
    const alice = await nairaUser(JUNK(), { tier: 2, deposit: N(20_000) });
    const d = await draftPayout(alice.actor, { idempotencyKey: key(), bankCode: "044", accountNumber: "0123456782", amount: N(5_000) });
    if (!d.ok) throw new Error(d.message);
    await confirmWithLock(alice, d.op);
    const op = await NairaOperation.findById(d.op.opId);
    expect(op!.status).toBe("completed");
    await settlePayout(op!, "reversed");
    await settlePayout((await NairaOperation.findById(d.op.opId))!, "reversed");
    expect(await userBalance(alice.user._id)).toBe(N(20_000));
    expect((await NairaOperation.findById(d.op.opId))!.status).toBe("failed");
    expect((await reconcile("test")).ok).toBe(true);
  });
});

describe("history", () => {
  it("naira shows in the one history with crypto, and on its own with the NGN filter", async () => {
    const alice = await nairaUser(JUNK(), { deposit: N(2_000) });
    const all = await listHistory(alice.actor, {});
    if (!all.ok) throw new Error(all.reason);
    expect(all.items).toHaveLength(1);
    expect(all.items[0]).toMatchObject({ kind: "naira", asset: "NGN", opKind: "deposit", direction: "in", amountFormatted: "₦2,000", status: "confirmed", title: "From Test Sender" });
    const ngn = await listHistory(alice.actor, { asset: "NGN" });
    expect(ngn.ok && ngn.items).toHaveLength(1);
    const eth = await listHistory(alice.actor, { asset: "ETH" });
    expect(eth.ok && eth.items).toEqual([]);
    const out = await listHistory(alice.actor, { direction: "out" });
    expect(out.ok && out.items).toEqual([]);
  });
});
