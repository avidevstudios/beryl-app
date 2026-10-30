import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { keccak256, parseEther, type Hex } from "viem";
import { mnemonicToEntropy } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { Notification } from "@/models/Misc";
import { BeryvaApproval } from "@/models/beryva/BeryvaApproval";
import { BeryvaSend } from "@/models/beryva/BeryvaSend";
import { BeryvaTransfer } from "@/models/beryva/BeryvaTransfer";
import { NairaJournal } from "@/models/beryva/naira/NairaJournal";
import { NairaOperation } from "@/models/beryva/naira/NairaOperation";
import { setSendChainsForTests } from "@/server/beryva/send/chains";
import { prepareSend, submitSend } from "@/server/beryva/send/send.service";
import { refreshSend } from "@/server/beryva/send/tracker";
import { setNairaProvidersForTests } from "@/server/beryva/naira/providers";
import { draftTrade, liveQuote } from "@/server/beryva/naira/trade.service";
import { confirmNairaOp, getNairaOp } from "@/server/beryva/naira/transfer.service";
import { setTreasuryForTests, TREASURY_OWNER_ID } from "@/server/beryva/naira/treasury";
import { LEDGER, balanceOf, userBalance } from "@/server/beryva/naira/ledger";
import { reconcile } from "@/server/beryva/naira/reconcile.service";
import { nairaTradeSchema } from "@/validators/beryva-naira";
import { deriveWallet } from "@/lib/beryva/keys/derive";
import { signSend } from "@/lib/beryva/keys/sign";
import { FakeNetworks } from "@/tests/helpers/fake-chains";
import { confirmWithLock, nairaUser, useSimulatedNaira } from "@/tests/helpers/naira";

// Phase I-7: buying and selling crypto with naira: the live quote, its
// expiry, the Beryva lock bound to the quote, delivery from the test
// treasury, refunds, and naira credited for a confirmed sell.

const phrase = (p: string) => mnemonicToEntropy(p, wordlist);
const JUNK = () => phrase("test test test test test test test test test test test junk");
const TREASURY = () => phrase("letter advice cage absurd amount doctor acoustic avoid letter advice cage above");
const key = () => randomUUID().replace(/-/g, "");
const N = (naira: number) => naira * 100;
const USER_EVM = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";

let net: FakeNetworks;
const treasury = () => deriveWallet(TREASURY()).addresses;

beforeAll(async () => {
  await Promise.all([NairaJournal.createIndexes(), NairaOperation.createIndexes(), BeryvaSend.createIndexes(), BeryvaTransfer.createIndexes(), BeryvaApproval.createIndexes(), Notification.createIndexes()]);
});

beforeEach(() => {
  vi.stubEnv("BERYVA_ENABLED", "true");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://beryl.example");
  net = new FakeNetworks();
  setSendChainsForTests(net.chains());
  setTreasuryForTests(TREASURY());
  useSimulatedNaira();
  // The treasury holds 500 test USDC and gas money.
  net.usdc.set(treasury().evm.toLowerCase(), 500_000_000n);
  net.eth.set(treasury().evm.toLowerCase(), parseEther("1"));
});

afterEach(() => {
  setSendChainsForTests(null);
  setTreasuryForTests(undefined);
  setNairaProvidersForTests(null);
  vi.unstubAllEnvs();
});

describe("quotes", () => {
  it("quotes a buy with the rate, the fee and what you get, valid for 60 seconds", async () => {
    const ctx = await nairaUser(JUNK(), { tier: 2, deposit: N(50_000) });
    const q = await liveQuote(ctx.actor, { side: "buy", asset: "USDC", amount: "15075" });
    if (!q.ok) throw new Error(q.message);
    // ₦1,500 per USDC + 0.5% spread = ₦1,507.50; ₦15,075 buys 10 USDC; the fee is 1%.
    expect(q.quote).toMatchObject({ side: "buy", asset: "USDC", rate: 150_750, crypto: "10000000", cryptoFormatted: "10", fee: 15_075, naira: 1_522_575, nairaFormatted: "₦15,225.75" });
    const ttl = Date.parse(q.quote.expiresAt) - Date.now();
    expect(ttl).toBeGreaterThan(55_000);
    expect(ttl).toBeLessThanOrEqual(60_000);
  });

  it("needs Tier 2, a price, a big enough amount and coins in the treasury", async () => {
    const t1 = await nairaUser(JUNK(), { tier: 1 });
    expect(await liveQuote(t1.actor, { side: "buy", asset: "USDC", amount: "5000" })).toMatchObject({ ok: false, reason: "tier_required" });
    await NairaOperation.deleteMany({});
    const ctx = await nairaUser(phrase("abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"), { tier: 2 });
    expect(await liveQuote(ctx.actor, { side: "buy", asset: "USDC", amount: "500" })).toMatchObject({ ok: false, reason: "too_small" });
    expect(await liveQuote(ctx.actor, { side: "buy", asset: "USDC", amount: "1500000" })).toMatchObject({ ok: false, reason: "treasury_low" });
    useSimulatedNaira(null);
    expect(await liveQuote(ctx.actor, { side: "buy", asset: "USDC", amount: "5000" })).toMatchObject({ ok: false, reason: "quotes_unavailable" });
  });

  it("USDT isn't offered yet", () => {
    expect(nairaTradeSchema.safeParse({ side: "buy", asset: "USDT", amount: "5000", idempotencyKey: key() }).success).toBe(false);
  });
});

describe("buying", () => {
  async function buyDraft(amount = "15075") {
    const ctx = await nairaUser(JUNK(), { tier: 2, deposit: N(50_000) });
    const d = await draftTrade(ctx.actor, { idempotencyKey: key(), side: "buy", asset: "USDC", amount });
    if (!d.ok) throw new Error(d.message);
    return { ctx, d };
  }

  it("takes the naira, sends the coins from the test treasury, and completes when they confirm", async () => {
    const { ctx, d } = await buyDraft();
    expect(d.op).toMatchObject({ kind: "buy", status: "draft", amount: 1_507_500, fee: 15_075, trade: { asset: "USDC", cryptoAmount: "10000000", toAddress: USER_EVM } });
    expect(d.sendId).toBeNull();
    const r = await confirmWithLock(ctx, d.op);
    expect(r).toMatchObject({ ok: true, op: { status: "processing", trade: { sendId: expect.any(String) } } });
    expect(await userBalance(ctx.user._id)).toBe(N(50_000) - 1_522_575);
    expect(await balanceOf(LEDGER.tradesInFlight)).toBe(1_507_500);
    // The treasury signed and handed over exactly 10 USDC to the buyer.
    const send = await BeryvaSend.findOne({ userId: TREASURY_OWNER_ID });
    expect(send).toMatchObject({ asset: "USDC", toAddress: USER_EVM, amount: "10000000", status: "pending", naira: { role: "buy" } });
    expect(net.evmBroadcasts).toHaveLength(1);
    // The buyer has the usual "in" row, not announced again as an arrival.
    const inRow = await BeryvaTransfer.findOne({ userId: ctx.user._id, direction: "in" });
    expect(inRow).toMatchObject({ asset: "USDC", amount: "10000000" });
    expect(inRow!.notifiedAt).toBeInstanceOf(Date);

    net.evmReceipts.set(keccak256(net.evmBroadcasts[0] as Hex), { success: true, blockNumber: 999n, gasUsed: 52_000n, effectiveGasPrice: 1n });
    // Sends are checked at most every 10 seconds; the test doesn't wait.
    await refreshSend(send!, { force: true });
    const seen = await getNairaOp(ctx.actor, d.op.opId);
    expect(seen).toMatchObject({ ok: true, op: { status: "completed", trade: { hash: send!.hash, explorerUrl: expect.stringContaining("etherscan") } } });
    expect(await balanceOf(LEDGER.tradesInFlight)).toBe(0);
    expect(await balanceOf(LEDGER.cryptoDesk("simulated"))).toBe(-1_507_500);
    expect(await Notification.countDocuments({ userId: ctx.user._id, detail: { $regex: /^naira_buy_done/ } })).toBe(1);
    expect(await Notification.countDocuments({ userId: TREASURY_OWNER_ID })).toBe(0);
    expect((await reconcile("test")).ok).toBe(true);
  });

  it("an expired quote moves nothing, even with a lock approval", async () => {
    const { ctx, d } = await buyDraft();
    expect(await ctx.browser.confirmWithPin("482913", d.op.opId, d.op.intentHash!)).toMatchObject({ ok: true });
    const past = new Date(Date.now() - 1_000);
    await NairaOperation.updateOne({ _id: d.op.opId }, { $set: { expiresAt: past, "trade.quoteExpiresAt": past } });
    expect(await confirmNairaOp(ctx.actor, d.op.opId)).toMatchObject({ ok: false, reason: "quote_expired" });
    expect(await userBalance(ctx.user._id)).toBe(N(50_000));
    expect(net.evmBroadcasts).toHaveLength(0);
  });

  it("a lock check can't be made for an expired quote", async () => {
    const { ctx, d } = await buyDraft();
    const past = new Date(Date.now() - 1_000);
    await NairaOperation.updateOne({ _id: d.op.opId }, { $set: { expiresAt: past, "trade.quoteExpiresAt": past } });
    expect(await ctx.browser.confirmWithPin("482913", d.op.opId, d.op.intentHash!)).toMatchObject({ ok: false, reason: "send_unknown" });
  });

  it("a delivery the network refuses gives the naira and the fee back", async () => {
    const { ctx, d } = await buyDraft();
    net.rejectNext = "rejected";
    const r = await confirmWithLock(ctx, d.op);
    expect(r).toMatchObject({ ok: true, op: { status: "failed", failure: expect.stringContaining("back in your balance") } });
    expect(await userBalance(ctx.user._id)).toBe(N(50_000));
    expect(await balanceOf(LEDGER.tradesInFlight)).toBe(0);
    expect(await balanceOf(LEDGER.fees)).toBe(0);
    expect((await reconcile("test")).ok).toBe(true);
  });

  it("a delivery that fails on chain later is refunded once", async () => {
    const { ctx, d } = await buyDraft();
    await confirmWithLock(ctx, d.op);
    net.evmReceipts.set(keccak256(net.evmBroadcasts[0] as Hex), { success: false, blockNumber: 999n, gasUsed: 52_000n, effectiveGasPrice: 1n });
    const send = (await BeryvaSend.findOne({ userId: TREASURY_OWNER_ID }))!;
    await refreshSend(send, { force: true });
    await getNairaOp(ctx.actor, d.op.opId);
    expect((await NairaOperation.findById(d.op.opId))!.status).toBe("failed");
    expect(await userBalance(ctx.user._id)).toBe(N(50_000));
    expect(await NairaJournal.countDocuments({ kind: "buy_refund" })).toBe(1);
  });

  it("a treasury without enough coins is refused before any naira moves", async () => {
    const { ctx, d } = await buyDraft();
    net.usdc.set(treasury().evm.toLowerCase(), 1n);
    expect(await confirmWithLock(ctx, d.op)).toMatchObject({ ok: false, reason: "treasury_low" });
    expect(await userBalance(ctx.user._id)).toBe(N(50_000));
  });

  it("can't buy for more than the balance", async () => {
    const ctx = await nairaUser(JUNK(), { tier: 2, deposit: N(10_000) });
    expect(await draftTrade(ctx.actor, { idempotencyKey: key(), side: "buy", asset: "USDC", amount: "15075" })).toMatchObject({ ok: false, reason: "insufficient" });
  });
});

describe("selling", () => {
  it("sends the coins to the treasury with the BitKorra lock, and credits naira once they confirm", async () => {
    const ctx = await nairaUser(JUNK(), { tier: 2 });
    net.usdc.set(USER_EVM.toLowerCase(), 50_000_000n);
    net.eth.set(USER_EVM.toLowerCase(), parseEther("1"));
    const d = await draftTrade(ctx.actor, { idempotencyKey: key(), side: "sell", asset: "USDC", amount: "20" });
    if (!d.ok) throw new Error(d.message);
    // ₦1,500 − 0.5% = ₦1,492.50 per USDC: 20 USDC = ₦29,850, less the 1% fee (₦298.50).
    expect(d.quote).toMatchObject({ rate: 149_250, naira: 2_955_150, fee: 29_850 });
    expect(d.op).toMatchObject({ kind: "sell", status: "draft", amount: 2_955_150, trade: { toAddress: treasury().evm } });
    const send = await BeryvaSend.findById(d.sendId);
    expect(send).toMatchObject({ toAddress: treasury().evm.toLowerCase(), amount: "20000000", status: "draft", naira: { role: "sell" } });
    // The send can't outlive the quote.
    expect(send!.expiresAt.getTime()).toBe(Date.parse(d.quote.expiresAt));

    const p = await prepareSend(ctx.actor, d.sendId!);
    if (!p.ok) throw new Error(p.reason);
    expect(p.prepared.send.naira).toEqual({ opId: d.op.opId, role: "sell" });
    expect(await ctx.browser.confirmWithPin("482913", d.sendId!, p.prepared.unsigned.intentHash)).toMatchObject({ ok: true });
    const { signed } = signSend(ctx.browser.entropy, { asset: "USDC", payload: p.prepared.unsigned.payload, intentHash: p.prepared.unsigned.intentHash, expect: { to: p.prepared.send.to, amount: p.prepared.send.amount } });
    expect(await submitSend(ctx.actor, d.sendId!, signed)).toMatchObject({ ok: true, send: { status: "pending" } });
    expect(await getNairaOp(ctx.actor, d.op.opId)).toMatchObject({ ok: true, op: { status: "processing" } });
    expect(await userBalance(ctx.user._id)).toBe(0);

    net.evmReceipts.set(keccak256(signed as Hex), { success: true, blockNumber: 999n, gasUsed: 52_000n, effectiveGasPrice: 1n });
    await refreshSend((await BeryvaSend.findById(d.sendId))!, { force: true });
    expect((await NairaOperation.findById(d.op.opId))!.status).toBe("completed");
    expect(await userBalance(ctx.user._id)).toBe(2_955_150);
    expect(await balanceOf(LEDGER.fees)).toBe(29_850);
    // Checking again credits nothing more.
    await getNairaOp(ctx.actor, d.op.opId);
    expect(await NairaJournal.countDocuments({ kind: "sell" })).toBe(1);
    expect(await Notification.countDocuments({ userId: ctx.user._id, detail: { $regex: /^naira_sell_done/ } })).toBe(1);
    expect((await reconcile("test")).ok).toBe(true);
  });

  it("a sell whose crypto send fails credits nothing", async () => {
    const ctx = await nairaUser(JUNK(), { tier: 2 });
    net.usdc.set(USER_EVM.toLowerCase(), 50_000_000n);
    net.eth.set(USER_EVM.toLowerCase(), parseEther("1"));
    const d = await draftTrade(ctx.actor, { idempotencyKey: key(), side: "sell", asset: "USDC", amount: "5" });
    if (!d.ok) throw new Error(d.message);
    const p = await prepareSend(ctx.actor, d.sendId!);
    if (!p.ok) throw new Error(p.reason);
    await ctx.browser.confirmWithPin("482913", d.sendId!, p.prepared.unsigned.intentHash);
    const { signed } = signSend(ctx.browser.entropy, { asset: "USDC", payload: p.prepared.unsigned.payload, intentHash: p.prepared.unsigned.intentHash, expect: { to: p.prepared.send.to, amount: p.prepared.send.amount } });
    await submitSend(ctx.actor, d.sendId!, signed);
    net.evmReceipts.set(keccak256(signed as Hex), { success: false, blockNumber: 999n, gasUsed: 52_000n, effectiveGasPrice: 1n });
    await refreshSend((await BeryvaSend.findById(d.sendId))!, { force: true });
    expect((await NairaOperation.findById(d.op.opId))!).toMatchObject({ status: "failed", failureReason: "send_failed" });
    expect(await userBalance(ctx.user._id)).toBe(0);
  });

  it("a sell larger than the wallet holds is refused, and nothing is left behind", async () => {
    const ctx = await nairaUser(JUNK(), { tier: 2 });
    net.usdc.set(USER_EVM.toLowerCase(), 1_000_000n);
    net.eth.set(USER_EVM.toLowerCase(), parseEther("1"));
    expect(await draftTrade(ctx.actor, { idempotencyKey: key(), side: "sell", asset: "USDC", amount: "20" })).toMatchObject({ ok: false, reason: "insufficient" });
    expect(await NairaOperation.countDocuments({ kind: "sell", status: "draft" })).toBe(0);
  });
});
