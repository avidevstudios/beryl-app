import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { jar, makeAdmin } from "@/tests/helpers/admin";

vi.mock("next/headers", () => ({ cookies: () => (globalThis as { __adminCookies?: unknown }).__adminCookies }));

import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { mnemonicToEntropy } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { Types } from "mongoose";
import { AdminApproval } from "@/models/admin/AdminApproval";
import { AdminAuditLog } from "@/models/admin/AdminAuditLog";
import { NairaJournal } from "@/models/beryva/naira/NairaJournal";
import { NairaOperation } from "@/models/beryva/naira/NairaOperation";
import { NairaKyc } from "@/models/beryva/naira/NairaKyc";
import { NairaAccount } from "@/models/beryva/naira/NairaAccount";
import { BeryvaApproval } from "@/models/beryva/BeryvaApproval";
import { KillSwitch, MoneyControl } from "@/models/beryva/MoneyControls";
import { createSessionToken } from "@/server/lib/session";
import { setNairaProvidersForTests } from "@/server/beryva/naira/providers";
import { setSendChainsForTests } from "@/server/beryva/send/chains";
import { LEDGER, trialBalance, userBalance } from "@/server/beryva/naira/ledger";
import { reconcile } from "@/server/beryva/naira/reconcile.service";
import { draftTransfer } from "@/server/beryva/naira/transfer.service";
import { draftTrade } from "@/server/beryva/naira/trade.service";
import { outflowRefusal } from "@/server/beryva/naira/checks";
import { createDraft } from "@/server/beryva/send/send.service";
import { createSwapDraft } from "@/server/beryva/swap/swap.service";
import { cancelApproval, decideApproval, requestApproval } from "@/server/admin/approvals.service";
import { freezeMoney } from "@/server/admin/users.service";
import { pauseSwitch, requestResume } from "@/server/admin/switches.service";
import { requestAdjustment } from "@/server/admin/money.service";
import { confirmWithLock, nairaUser, useSimulatedNaira } from "@/tests/helpers/naira";
import { FakeNetworks } from "@/tests/helpers/fake-chains";
import * as nairaRoute from "@/app/api/beryva/naira/route";
import * as pausesRoute from "@/app/api/beryva/pauses/route";

// Phase A-1: four-eyes on high-risk money actions, manual ledger
// adjustments that stay balanced, freezes, raised limits, and kill
// switches that stop exactly the features they name.

const phrase = (p: string) => mnemonicToEntropy(p, wordlist);
const ABANDON = () => phrase("abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about");
const LEGAL = () => phrase("legal winner thank year wave sausage worth useful legal winner thank yellow");
const key = () => randomUUID().replace(/-/g, "");
const N = (naira: number) => naira * 100;
const R = "Checked with the person on a call";

beforeAll(async () => {
  await Promise.all([NairaJournal.createIndexes(), NairaOperation.createIndexes(), NairaKyc.createIndexes(), NairaAccount.createIndexes(), BeryvaApproval.createIndexes(), KillSwitch.createIndexes(), MoneyControl.createIndexes()]);
});

beforeEach(() => {
  jar.clear();
  vi.stubEnv("BERYVA_ENABLED", "true");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://beryl.example");
  setSendChainsForTests(new FakeNetworks().chains());
  useSimulatedNaira();
});

afterEach(() => {
  setSendChainsForTests(null);
  setNairaProvidersForTests(null);
  vi.unstubAllEnvs();
});

async function ledgerIsBalanced() {
  const tb = await trialBalance();
  expect(tb.debits).toBe(tb.credits);
  expect(tb.assets).toBe(tb.owed);
}

describe("four-eyes", () => {
  it("the admin who asked can't approve (or turn down) it; another admin can, and it runs once", async () => {
    const [a, b] = [await makeAdmin("compliance"), await makeAdmin("owner")];
    const p = await nairaUser(ABANDON(), { tier: 1 });
    const asked = await requestAdjustment(a.actor, { userId: p.user._id.toString(), direction: "credit", amountKobo: N(2500), reason: R });
    if (!asked.ok) throw new Error(asked.message);
    expect(asked.approval).toMatchObject({ status: "pending", mine: true });
    expect(await userBalance(p.user._id)).toBe(0);

    expect(await decideApproval(a.actor, asked.approval.approvalId, { approve: true, reason: R })).toMatchObject({ ok: false, reason: "own_request" });
    expect(await decideApproval(a.actor, asked.approval.approvalId, { approve: false, reason: R })).toMatchObject({ ok: false, reason: "own_request" });
    expect(await AdminAuditLog.countDocuments({ approvalId: new Types.ObjectId(asked.approval.approvalId), outcome: "denied" })).toBe(2);
    expect(await userBalance(p.user._id)).toBe(0);

    expect(await decideApproval(b.actor, asked.approval.approvalId, { approve: true, reason: "short" })).toMatchObject({ ok: false, reason: "reason_required" });
    const done = await decideApproval(b.actor, asked.approval.approvalId, { approve: true, reason: R });
    expect(done).toMatchObject({ ok: true, approval: { status: "approved" } });
    expect(await userBalance(p.user._id)).toBe(N(2500));
    expect(await decideApproval(b.actor, asked.approval.approvalId, { approve: true, reason: R })).toMatchObject({ ok: false, reason: "conflict" });
    expect(await userBalance(p.user._id)).toBe(N(2500));
    // Asked, approved and run: three rows, linked by the request.
    const steps = await AdminAuditLog.find({ approvalId: new Types.ObjectId(asked.approval.approvalId), outcome: { $ne: "denied" } }).sort({ at: 1 }).lean();
    expect(steps.map((s) => s.action)).toEqual(["request_ledger_adjustment", "approve_ledger_adjustment", "run_ledger_adjustment"]);
  });

  it("a role without the permission can't approve, two approvers at once run it once, and only the asker can cancel", async () => {
    const [a, b, c, support] = [await makeAdmin("compliance"), await makeAdmin("owner"), await makeAdmin("compliance"), await makeAdmin("support")];
    const p = await nairaUser(ABANDON(), { tier: 1 });
    const asked = await requestAdjustment(a.actor, { userId: p.user._id.toString(), direction: "credit", amountKobo: N(100), reason: R });
    if (!asked.ok) throw new Error(asked.message);
    expect(await decideApproval(support.actor, asked.approval.approvalId, { approve: true, reason: R })).toMatchObject({ ok: false, reason: "forbidden" });
    const both = await Promise.all([decideApproval(b.actor, asked.approval.approvalId, { approve: true, reason: R }), decideApproval(c.actor, asked.approval.approvalId, { approve: true, reason: R })]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(await NairaJournal.countDocuments({ kind: "adjustment" })).toBe(1);

    const second = await requestApproval(a.actor, { kind: "unfreeze_money", userId: p.user._id.toString(), reason: R });
    expect(second).toMatchObject({ ok: false, reason: "conflict" }); // not frozen
    expect(await freezeMoney(b.actor, p.user._id.toString(), { reason: R })).toEqual({ ok: true });
    const unfreeze = await requestApproval(a.actor, { kind: "unfreeze_money", userId: p.user._id.toString(), reason: R });
    if (!unfreeze.ok) throw new Error(unfreeze.message);
    expect(await requestApproval(c.actor, { kind: "unfreeze_money", userId: p.user._id.toString(), reason: R })).toMatchObject({ ok: false, reason: "conflict" });
    expect(await cancelApproval(b.actor, unfreeze.approval.approvalId)).toMatchObject({ ok: false });
    expect(await cancelApproval(a.actor, unfreeze.approval.approvalId)).toEqual({ ok: true });
    expect(await decideApproval(b.actor, unfreeze.approval.approvalId, { approve: true, reason: R })).toMatchObject({ ok: false, reason: "conflict" });
  });

  it("an expired request can't be approved", async () => {
    const [a, b] = [await makeAdmin("compliance"), await makeAdmin("owner")];
    const p = await nairaUser(ABANDON(), { tier: 1 });
    const asked = await requestAdjustment(a.actor, { userId: p.user._id.toString(), direction: "credit", amountKobo: N(10), reason: R });
    if (!asked.ok) throw new Error(asked.message);
    await AdminApproval.updateOne({ _id: asked.approval.approvalId }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await decideApproval(b.actor, asked.approval.approvalId, { approve: true, reason: R })).toMatchObject({ ok: false, reason: "expired" });
    expect(await userBalance(p.user._id)).toBe(0);
  });
});

describe("ledger adjustments", () => {
  it("are one balanced journal each way, never edit old entries, and can't push a balance below zero", async () => {
    const [a, b] = [await makeAdmin("compliance"), await makeAdmin("owner")];
    const p = await nairaUser(ABANDON(), { tier: 1, deposit: N(1000) });
    const before = await NairaJournal.find({}).lean();
    const approve = async (direction: "credit" | "debit", amount: number) => {
      const asked = await requestAdjustment(a.actor, { userId: p.user._id.toString(), direction, amountKobo: amount, reason: R });
      if (!asked.ok) throw new Error(asked.message);
      return decideApproval(b.actor, asked.approval.approvalId, { approve: true, reason: R });
    };
    expect(await approve("credit", N(250))).toMatchObject({ ok: true, approval: { status: "approved" } });
    expect(await userBalance(p.user._id)).toBe(N(1250));
    expect(await approve("debit", N(50))).toMatchObject({ ok: true, approval: { status: "approved" } });
    expect(await userBalance(p.user._id)).toBe(N(1200));
    await ledgerIsBalanced();
    // More than they have: refused by the ledger, nothing moves, the request shows failed.
    const tooMuch = await approve("debit", N(5000));
    expect(tooMuch).toMatchObject({ ok: true, approval: { status: "failed" } });
    expect(await userBalance(p.user._id)).toBe(N(1200));
    await ledgerIsBalanced();

    const adj = await NairaJournal.find({ kind: "adjustment" }).lean();
    expect(adj.map((j) => j.lines)).toEqual([
      [{ debit: LEDGER.adjustmentsIn, credit: LEDGER.user(p.user._id), amount: N(250) }],
      [{ debit: LEDGER.user(p.user._id), credit: LEDGER.adjustmentsOut, amount: N(50) }],
    ]);
    // The journals that were there before are untouched.
    const after = await NairaJournal.find({ _id: { $in: before.map((j) => j._id) } }).lean();
    expect(after).toEqual(before);
    // Reconciliation still passes (debits = credits, holdings = what's owed).
    const run = await reconcile("test");
    expect(run.problems.filter((x) => !x.startsWith("Provider"))).toEqual([]);
  });

  it("refuses amounts that aren't positive whole kobo or are too large", async () => {
    const a = await makeAdmin("compliance");
    const p = await nairaUser(ABANDON(), { tier: 1 });
    for (const amount of [0, -5, 1.5, 10_000_000 * 100 + 1]) {
      expect(await requestAdjustment(a.actor, { userId: p.user._id.toString(), direction: "credit", amountKobo: amount, reason: R })).toMatchObject({ ok: false, reason: "bad_input" });
    }
  });
});

describe("freezes and raised limits", () => {
  it("a frozen person can't move naira or send crypto, until a second admin unfreezes them", async () => {
    const [a, b] = [await makeAdmin("support"), await makeAdmin("compliance")];
    const c = await makeAdmin("owner");
    const p = await nairaUser(ABANDON(), { tier: 1, deposit: N(5000) });
    const q = await nairaUser(LEGAL(), { tier: 1 });
    expect(await freezeMoney(a.actor, p.user._id.toString(), { reason: R })).toEqual({ ok: true });
    expect(await freezeMoney(a.actor, p.user._id.toString(), { reason: R })).toMatchObject({ ok: false, reason: "conflict" });
    expect(await draftTransfer(p.actor, { idempotencyKey: key(), username: q.user.username, amount: N(100) })).toMatchObject({ ok: false, reason: "frozen" });
    expect(await createDraft(p.actor, { idempotencyKey: key(), asset: "ETH", to: { kind: "address", value: "0x0000000000000000000000000000000000000001" }, amount: "0.01" })).toMatchObject({ ok: false, reason: "frozen" });
    // Support can freeze but can't ask to unfreeze.
    expect(await requestApproval(a.actor, { kind: "unfreeze_money", userId: p.user._id.toString(), reason: R })).toMatchObject({ ok: false, reason: "forbidden" });
    const asked = await requestApproval(b.actor, { kind: "unfreeze_money", userId: p.user._id.toString(), reason: R });
    if (!asked.ok) throw new Error(asked.message);
    expect(await draftTransfer(p.actor, { idempotencyKey: key(), username: q.user.username, amount: N(100) })).toMatchObject({ ok: false, reason: "frozen" });
    expect(await decideApproval(c.actor, asked.approval.approvalId, { approve: true, reason: R })).toMatchObject({ ok: true, approval: { status: "approved" } });
    expect(await draftTransfer(p.actor, { idempotencyKey: key(), username: q.user.username, amount: N(100) })).toMatchObject({ ok: true });
  });

  it("raised limits apply only once approved, and only upward", async () => {
    const [a, b] = [await makeAdmin("compliance"), await makeAdmin("owner")];
    const p = await nairaUser(ABANDON(), { tier: 1 });
    const over = { userId: p.user._id, tier: 1 as const, amount: N(80_000) };
    expect(await outflowRefusal(over)).toMatchObject({ code: "limit_per_transfer" });
    const asked = await requestApproval(a.actor, { kind: "raise_limits", userId: p.user._id.toString(), perTransfer: N(100_000), dailyOut: N(200_000), untilDays: 7, reason: R });
    if (!asked.ok) throw new Error(asked.message);
    expect(await outflowRefusal(over)).toMatchObject({ code: "limit_per_transfer" });
    expect(await decideApproval(b.actor, asked.approval.approvalId, { approve: true, reason: R })).toMatchObject({ ok: true });
    expect(await outflowRefusal(over)).toBeNull();
    // A "raise" below the tier's own limit changes nothing.
    await MoneyControl.updateOne({ userId: p.user._id }, { $set: { "limits.perTransfer": N(10) } });
    expect(await outflowRefusal({ ...over, amount: N(40_000) })).toBeNull();
    // Past its end date, the tier's limits are back.
    await MoneyControl.updateOne({ userId: p.user._id }, { $set: { "limits.perTransfer": N(100_000), "limits.until": new Date(Date.now() - 1000) } });
    expect(await outflowRefusal(over)).toMatchObject({ code: "limit_per_transfer" });
  });
});

describe("kill switches", () => {
  async function pause(key: string) {
    const a = await makeAdmin("support");
    expect(await pauseSwitch(a.actor, key, { reason: R })).toEqual({ ok: true });
    return a;
  }

  it("sends stop crypto sends only", async () => {
    const p = await nairaUser(ABANDON(), { tier: 1, deposit: N(1000) });
    const q = await nairaUser(LEGAL(), { tier: 1 });
    await pause("sends");
    expect(await createDraft(p.actor, { idempotencyKey: key(), asset: "ETH", to: { kind: "address", value: "0x0000000000000000000000000000000000000001" }, amount: "0.01" })).toMatchObject({ ok: false, reason: "paused" });
    expect(await draftTransfer(p.actor, { idempotencyKey: key(), username: q.user.username, amount: N(100) })).toMatchObject({ ok: true });
  });

  it("swaps stop swaps only", async () => {
    const p = await nairaUser(ABANDON(), { tier: 1 });
    await pause("swaps");
    expect(await createSwapDraft(p.actor, { idempotencyKey: key(), from: "ETH", amount: "0.01", slippageBps: 50 } as never)).toMatchObject({ ok: false, reason: "paused" });
    expect(await createDraft(p.actor, { idempotencyKey: key(), asset: "ETH", to: { kind: "address", value: "0x0000000000000000000000000000000000000001" }, amount: "0.01" })).not.toMatchObject({ reason: "paused" });
  });

  it("naira transfers stop drafts, and also a confirm reviewed before the pause", async () => {
    const p = await nairaUser(ABANDON(), { tier: 1, deposit: N(1000) });
    const q = await nairaUser(LEGAL(), { tier: 1 });
    const draft = await draftTransfer(p.actor, { idempotencyKey: key(), username: q.user.username, amount: N(100) });
    if (!draft.ok) throw new Error(draft.message);
    await pause("naira_transfers");
    expect(await draftTransfer(p.actor, { idempotencyKey: key(), username: q.user.username, amount: N(100) })).toMatchObject({ ok: false, reason: "paused" });
    expect(await confirmWithLock(p, draft.op)).toMatchObject({ ok: false, reason: "paused" });
    expect(await userBalance(p.user._id)).toBe(N(1000));
  });

  it("trades stop buying and selling, not transfers", async () => {
    const p = await nairaUser(ABANDON(), { tier: 2, deposit: N(20_000) });
    const q = await nairaUser(LEGAL(), { tier: 1 });
    await pause("trades");
    expect(await draftTrade(p.actor, { idempotencyKey: key(), side: "buy", asset: "USDC", amount: "5000" })).toMatchObject({ ok: false, reason: "paused" });
    expect(await draftTransfer(p.actor, { idempotencyKey: key(), username: q.user.username, amount: N(100) })).toMatchObject({ ok: true });
  });

  it("the whole money area answers 503 with the message; the pause banner still answers; turning it back on is four-eyes", async () => {
    const p = await nairaUser(ABANDON(), { tier: 1 });
    jar.set("beryl_session", await createSessionToken({ userId: p.user._id.toString(), sessionId: p.sessionId }));
    const get = (path: string) => new NextRequest(`http://localhost:3000${path}`);
    expect((await nairaRoute.GET(get("/api/beryva/naira"))).status).toBe(200);
    const a = await pause("money");
    const res = await nairaRoute.GET(get("/api/beryva/naira"));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatchObject({ code: "money_paused", message: expect.stringContaining("paused") });
    jar.set("beryl_session", await createSessionToken({ userId: p.user._id.toString(), sessionId: p.sessionId }));
    const banner = await (await pausesRoute.GET()).json();
    expect(banner).toMatchObject({ pauses: [{ key: "money" }], frozen: false });

    // Support can pause but not ask to resume; compliance asks; the asker can't approve; another admin does.
    expect(await requestResume(a.actor, "money", { reason: R })).toMatchObject({ ok: false, reason: "forbidden" });
    const [c, o] = [await makeAdmin("compliance"), await makeAdmin("owner")];
    const asked = await requestResume(c.actor, "money", { reason: R });
    if (!asked.ok) throw new Error(asked.message);
    expect(await decideApproval(c.actor, asked.approval.approvalId, { approve: true, reason: R })).toMatchObject({ ok: false, reason: "own_request" });
    expect(await KillSwitch.findOne({ key: "money" }).lean()).toMatchObject({ paused: true });
    expect(await decideApproval(o.actor, asked.approval.approvalId, { approve: true, reason: R })).toMatchObject({ ok: true });
    jar.set("beryl_session", await createSessionToken({ userId: p.user._id.toString(), sessionId: p.sessionId }));
    expect((await nairaRoute.GET(get("/api/beryva/naira"))).status).toBe(200);
  });

  it("refuses an unknown switch, a pause of a paused feature, and a long dash in the message", async () => {
    const a = await makeAdmin("owner");
    expect(await pauseSwitch(a.actor, "everything", { reason: R })).toMatchObject({ ok: false, reason: "not_found" });
    expect(await pauseSwitch(a.actor, "sends", { reason: R, message: `Paused ${String.fromCharCode(0x2014)} back soon` })).toMatchObject({ ok: false, reason: "bad_input" });
    expect(await pauseSwitch(a.actor, "sends", { reason: R })).toEqual({ ok: true });
    expect(await pauseSwitch(a.actor, "sends", { reason: R })).toMatchObject({ ok: false, reason: "conflict" });
  });
});
