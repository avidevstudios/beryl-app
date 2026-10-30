import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { encodeAbiParameters, encodeEventTopics, getAddress, keccak256, parseEther, parseUnits, type Hex } from "viem";
import { mnemonicToEntropy } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { Notification } from "@/models/Misc";
import { BeryvaApproval } from "@/models/beryva/BeryvaApproval";
import { BeryvaSend } from "@/models/beryva/BeryvaSend";
import { BeryvaTransfer } from "@/models/beryva/BeryvaTransfer";
import { BeryvaWallet } from "@/models/beryva/BeryvaWallet";
import { WalletAuditLog } from "@/models/beryva/WalletAuditLog";
import { setSendChainsForTests } from "@/server/beryva/send/chains";
import { prepareSend, submitSend, submitExternal, sendLimitsView } from "@/server/beryva/send/send.service";
import { refreshSend } from "@/server/beryva/send/tracker";
import { lockSession } from "@/server/beryva/lock/lock.service";
import { listHistory } from "@/server/beryva/send/history.service";
import { clearReservesCacheForTests, createApprovalDraft, createSwapDraft, quoteSwap } from "@/server/beryva/swap/swap.service";
import { signSend, SignRefusedError } from "@/lib/beryva/keys/sign";
import { buildEvmCall, describeEvm, evmIntentHash, serializeUnsignedEvm } from "@/lib/beryva/tx/evm";
import { buildSwapCall, PAIR_ABI } from "@/lib/beryva/tx/swap";
import { getAmountOut, minimumOut } from "@/lib/beryva/swap/amm";
import { setSwapContractsForTests, type SwapContracts } from "@/lib/beryva/swap-config";
import { walletAsset } from "@/lib/beryva/networks";
import { FakeNetworks } from "@/tests/helpers/fake-chains";
import { walletUser } from "@/tests/helpers/beryva-browser";

// Phase I-6: Beryva Swap end to end on fake networks: quotes that match the
// contract's maths, the USDC approval as its own lock-checked step, the swap
// bound to the exact transaction, key-worker refusals, limits, price impact,
// price moves, reverts, the real payout from the receipt, linked wallets,
// history and the audit log.

const ORIGIN = "https://beryl.example";
const JUNK = () => mnemonicToEntropy("test test test test test test test test test test test junk", wordlist);
const ME = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const OUTSIDE = "0x58A57ed9d8d624cBD12e2C467D34787555bB1b25";
const USDC = getAddress(walletAsset("USDC")!.tokenAddress!);
const CONTRACTS: SwapContracts = {
  chainId: 11155111,
  factory: "0x1111111111111111111111111111111111111111",
  router: "0x2222222222222222222222222222222222222222",
  pair: "0x3333333333333333333333333333333333333333",
  weth: "0x7b79995e5f793A07Bc00c21412e50Ecae098E7f9",
  deployBlock: 1,
};
const R_USDC = parseUnits("30000", 6);
const R_ETH = parseEther("10");

let net: FakeNetworks;

beforeAll(async () => {
  await Promise.all([BeryvaSend.createIndexes(), BeryvaTransfer.createIndexes(), BeryvaApproval.createIndexes(), BeryvaWallet.createIndexes(), Notification.createIndexes()]);
});

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_APP_URL", ORIGIN);
  vi.stubEnv("BERYVA_ENABLED", "true");
  net = new FakeNetworks();
  net.router = CONTRACTS.router;
  // USDC (0x1c…) sorts before WETH (0x7b…), so it's token0.
  net.pool = { reserve0: R_USDC, reserve1: R_ETH, token0: USDC };
  setSendChainsForTests(net.chains());
  setSwapContractsForTests(CONTRACTS);
  clearReservesCacheForTests();
});

afterEach(() => {
  setSendChainsForTests(null);
  setSwapContractsForTests(undefined);
  vi.unstubAllEnvs();
});

const key = () => randomUUID().replace(/-/g, "");
const allow = (owner: string, amount: bigint) => net.allowances.set(`${USDC.toLowerCase()}|${owner.toLowerCase()}|${CONTRACTS.router.toLowerCase()}`, amount);

/** Prepare, PIN for this exact transaction, sign in the "worker" (with what the confirm page shows), submit. */
async function confirmWithPin(ctx: Awaited<ReturnType<typeof walletUser>>, sendId: string) {
  const p = await prepareSend(ctx.actor, sendId);
  if (!p.ok) throw new Error(`prepare refused: ${p.reason}`);
  expect(await ctx.browser.confirmWithPin("482913", sendId, p.prepared.unsigned.intentHash)).toMatchObject({ ok: true });
  const s = p.prepared.send;
  const { signed } = signSend(ctx.browser.entropy, {
    asset: s.asset,
    payload: p.prepared.unsigned.payload,
    intentHash: p.prepared.unsigned.intentHash,
    expect: { to: s.to, amount: s.amount, kind: s.kind, minOut: s.swap?.minOut },
  });
  return { prepared: p.prepared, signed, submitted: await submitSend(ctx.actor, sendId, signed) };
}

function swapLog(amountUsdcOut: bigint, amountEthOut: bigint) {
  return {
    address: CONTRACTS.pair,
    topics: encodeEventTopics({ abi: PAIR_ABI, eventName: "Swap", args: { sender: CONTRACTS.router, to: ME } }) as Hex[],
    data: encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }], [0n, 0n, amountUsdcOut, amountEthOut]),
  };
}

describe("quotes", () => {
  it("match the contract's maths: output, minimum after slippage, price impact and the pool fee", async () => {
    const ctx = await walletUser(JUNK());
    net.eth.set(ME.toLowerCase(), parseEther("2"));
    const q = await quoteSwap(ctx.actor, { from: "ETH", amount: "1", slippageBps: 50 });
    if (!q.ok) throw new Error(q.message);
    const out = getAmountOut(parseEther("1"), R_ETH, R_USDC);
    expect(out).toBe(2_719_832_681n); // the Foundry test's vector
    expect(q.quote).toMatchObject({ from: "ETH", to: "USDC", quotedOut: out.toString(), minOut: minimumOut(out, 50).toString(), needsApproval: false, problem: null });
    expect(q.quote.priceImpactBps).toBe(910); // 1 / (10 + 1), rounded up
    expect(q.quote.impact).toBe("high");
    expect(q.quote.rate).toBe("1 ETH ≈ 3,000 USDC");
    expect(q.quote.poolFeeFormatted).toBe("0.003 ETH");
  });

  it("says what's wrong instead of failing later: balance, gas, limits and too much price impact", async () => {
    const ctx = await walletUser(JUNK());
    net.eth.set(ME.toLowerCase(), parseEther("0.1"));
    let q = await quoteSwap(ctx.actor, { from: "ETH", amount: "0.5" });
    expect(q.ok && q.quote.problem).toMatch(/more than you have/);
    q = await quoteSwap(ctx.actor, { from: "ETH", amount: "6" });
    expect(q.ok && q.quote.problem).toMatch(/move the pool's price by 37\.50%/);
    q = await quoteSwap(ctx.actor, { from: "USDC", amount: "1500" });
    expect(q.ok && q.quote.problem).toMatch(/up to 1000 USDC at a time/);
    q = await quoteSwap(ctx.actor, { from: "ETH", amount: "0.01", slippageBps: 5_000 });
    expect(q).toMatchObject({ ok: false, reason: "bad_input" });
  });

  it("is unavailable until the contracts are deployed, and needs an unlocked wallet", async () => {
    const ctx = await walletUser(JUNK());
    setSwapContractsForTests(null);
    expect(await quoteSwap(ctx.actor, { from: "ETH", amount: "0.1" })).toMatchObject({ ok: false, reason: "swap_unavailable" });
    setSwapContractsForTests(CONTRACTS);
    await lockSession(ctx.userId, ctx.sessionId);
    expect(await quoteSwap(ctx.actor, { from: "ETH", amount: "0.1" })).toMatchObject({ ok: false, reason: "locked" });
  });
});

describe("ETH to USDC", () => {
  it("review → PIN for this transaction → signed in the worker → relayed; two history rows; swap limits apart from send limits", async () => {
    const ctx = await walletUser(JUNK());
    net.eth.set(ME.toLowerCase(), parseEther("1"));
    const d = await createSwapDraft(ctx.actor, { idempotencyKey: key(), from: "ETH", amount: "0.1", slippageBps: 100 });
    if (!d.ok) throw new Error(d.message);
    expect(d.send).toMatchObject({ kind: "swap", asset: "ETH", to: CONTRACTS.router, amount: parseEther("0.1").toString(), swap: { from: "ETH", to: "USDC", slippageBps: 100 } });
    const out = getAmountOut(parseEther("0.1"), R_ETH, R_USDC);
    expect(d.send.swap!.minOut).toBe(minimumOut(out, 100).toString());

    const { submitted, prepared } = await confirmWithPin(ctx, d.send.sendId);
    if (!submitted.ok) throw new Error(submitted.message);
    expect(submitted.send.status).toBe("pending");
    // The relayed transaction is exactly the router call reviewed, paying out to this wallet.
    const tx = describeEvm(prepared.unsigned.payload as Hex);
    expect(tx).toMatchObject({ kind: "swap", asset: "ETH", output: "USDC", recipient: ME, minOut: minimumOut(out, 100) });
    expect(net.evmBroadcasts).toHaveLength(1);

    const rows = await BeryvaTransfer.find({ userId: ctx.user._id }).sort({ direction: 1 }).lean();
    expect(rows.map((r) => [r.direction, r.asset, r.kind, r.amount])).toEqual([
      ["in", "USDC", "swap", out.toString()],
      ["out", "ETH", "swap", parseEther("0.1").toString()],
    ]);
    expect(rows[0]!.swap).toMatchObject({ final: false });
    // Sends aren't counted against by swaps.
    expect((await sendLimitsView(ctx.user._id.toString())).find((l) => l.asset === "ETH")!.usedToday).toBe("0");
    const audit = await WalletAuditLog.find({ userId: ctx.user._id, sendId: { $exists: true } }).lean();
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(["swap_created", "swap_approved", "swap_broadcast"]));
    expect(audit.find((a) => a.action === "swap_broadcast")!.detail).toMatch(/^swap 0\.1 ETH for at least/);
    expect(await Notification.countDocuments({ userId: ctx.user._id, detail: /^swap_sent\|0\.1\|ETH\|/ })).toBe(1);
  });

  it("confirmed: the real payout from the receipt replaces the quote; no arrival notification for its own USDC", async () => {
    const ctx = await walletUser(JUNK());
    net.eth.set(ME.toLowerCase(), parseEther("1"));
    const d = await createSwapDraft(ctx.actor, { idempotencyKey: key(), from: "ETH", amount: "0.1" });
    if (!d.ok) throw new Error(d.message);
    const { submitted, signed } = await confirmWithPin(ctx, d.send.sendId);
    if (!submitted.ok) throw new Error(submitted.message);
    const paid = 296_000_000n;
    net.evmReceipts.set(keccak256(signed as Hex), { success: true, blockNumber: 999n, gasUsed: 110_000n, effectiveGasPrice: 1_000_000_000n, logs: [swapLog(paid, 0n)] });
    const send = await refreshSend((await BeryvaSend.findById(d.send.sendId))!, { force: true });
    expect(send).toMatchObject({ status: "confirmed", swap: { actualOut: paid.toString() } });
    const inbound = await BeryvaTransfer.findOne({ userId: ctx.user._id, direction: "in" }).lean();
    expect(inbound).toMatchObject({ status: "confirmed", amount: paid.toString(), swap: { amountOut: paid.toString(), final: true } });
    expect(await Notification.countDocuments({ userId: ctx.user._id, detail: /^swap_confirmed\|0\.1\|ETH\|296\|USDC/ })).toBe(1);
    expect(await Notification.countDocuments({ userId: ctx.user._id, detail: /^received/ })).toBe(0);
    expect(await WalletAuditLog.countDocuments({ userId: ctx.user._id, action: "swap_confirmed" })).toBe(1);
  });

  it("a swap that reverts on chain fails with a reason that says only the fee was paid", async () => {
    const ctx = await walletUser(JUNK());
    net.eth.set(ME.toLowerCase(), parseEther("1"));
    const d = await createSwapDraft(ctx.actor, { idempotencyKey: key(), from: "ETH", amount: "0.1" });
    if (!d.ok) throw new Error(d.message);
    const { signed } = await confirmWithPin(ctx, d.send.sendId);
    net.evmReceipts.set(keccak256(signed as Hex), { success: false, blockNumber: 999n, gasUsed: 90_000n, effectiveGasPrice: 1n });
    const send = await refreshSend((await BeryvaSend.findById(d.send.sendId))!, { force: true });
    expect(send).toMatchObject({ status: "failed", failureReason: "swap_reverted" });
    expect(await Notification.countDocuments({ userId: ctx.user._id, detail: /^swap_failed\|/ })).toBe(1);
  });

  it("the confirm page's fresh transaction keeps the reviewed amounts and minimum; a price that moved past it asks for a new quote", async () => {
    const ctx = await walletUser(JUNK());
    net.eth.set(ME.toLowerCase(), parseEther("1"));
    const d = await createSwapDraft(ctx.actor, { idempotencyKey: key(), from: "ETH", amount: "0.1" });
    if (!d.ok) throw new Error(d.message);
    await BeryvaSend.updateOne({ _id: d.send.sendId }, { $set: { "unsigned.preparedAt": new Date(Date.now() - 120_000) } });
    // The pool moved, but the reviewed minimum stays.
    net.pool = { ...net.pool, reserve0: R_USDC / 2n };
    clearReservesCacheForTests();
    const p = await prepareSend(ctx.actor, d.send.sendId);
    if (!p.ok) throw new Error(p.reason);
    expect(describeEvm(p.prepared.unsigned.payload as Hex)).toMatchObject({ kind: "swap", amount: parseEther("0.1"), minOut: BigInt(d.send.swap!.minOut) });
    // The network can't run it at that minimum any more.
    net.swapReverts = true;
    await BeryvaSend.updateOne({ _id: d.send.sendId }, { $set: { "unsigned.preparedAt": new Date(Date.now() - 120_000) } });
    expect(await prepareSend(ctx.actor, d.send.sendId)).toMatchObject({ ok: false, reason: "price_moved" });
    expect(await createSwapDraft(ctx.actor, { idempotencyKey: key(), from: "ETH", amount: "0.1" })).toMatchObject({ ok: false, reason: "price_moved" });
  });

  it("refuses too much price impact, more than the per-swap limit, and the daily swap limit", async () => {
    const ctx = await walletUser(JUNK());
    net.eth.set(ME.toLowerCase(), parseEther("10"));
    expect(await createSwapDraft(ctx.actor, { idempotencyKey: key(), from: "ETH", amount: "5" })).toMatchObject({ ok: false, reason: "impact_too_high" });
    net.pool = { reserve0: R_USDC * 100n, reserve1: R_ETH * 100n, token0: USDC };
    clearReservesCacheForTests();
    expect(await createSwapDraft(ctx.actor, { idempotencyKey: key(), from: "ETH", amount: "1.5" })).toMatchObject({ ok: false, reason: "limit_per_swap" });
    for (let i = 0; i < 3; i++) {
      const d = await createSwapDraft(ctx.actor, { idempotencyKey: key(), from: "ETH", amount: "1" });
      if (!d.ok) throw new Error(d.message);
      await confirmWithPin(ctx, d.send.sendId);
    }
    const over = await createSwapDraft(ctx.actor, { idempotencyKey: key(), from: "ETH", amount: "0.5" });
    expect(over).toMatchObject({ ok: false, reason: "limit_daily_swap" });
    expect(!over.ok && over.message).toMatch(/daily swap limit of 3 ETH/);
  });
});

describe("USDC to ETH and its approval", () => {
  it("needs an approval for exactly the amount, confirmed with the lock as its own step; then the swap", async () => {
    const ctx = await walletUser(JUNK());
    net.eth.set(ME.toLowerCase(), parseEther("1"));
    net.usdc.set(ME.toLowerCase(), parseUnits("500", 6));
    const q = await quoteSwap(ctx.actor, { from: "USDC", amount: "250" });
    expect(q.ok && q.quote.needsApproval).toBe(true);
    expect(await createSwapDraft(ctx.actor, { idempotencyKey: key(), from: "USDC", amount: "250" })).toMatchObject({ ok: false, reason: "approval_needed" });

    const a = await createApprovalDraft(ctx.actor, { idempotencyKey: key(), amount: "250" });
    if (!a.ok || !a.send) throw new Error("approval refused");
    expect(a.send).toMatchObject({ kind: "approve", asset: "USDC", to: CONTRACTS.router, amount: parseUnits("250", 6).toString() });
    const { submitted, prepared } = await confirmWithPin(ctx, a.send.sendId);
    if (!submitted.ok) throw new Error(submitted.message);
    expect(describeEvm(prepared.unsigned.payload as Hex)).toMatchObject({ kind: "approve", to: CONTRACTS.router, amount: parseUnits("250", 6) });
    expect(await BeryvaTransfer.findOne({ userId: ctx.user._id, kind: "approve" }).lean()).toMatchObject({ asset: "USDC", amount: parseUnits("250", 6).toString() });
    expect((await WalletAuditLog.findOne({ userId: ctx.user._id, action: "swap_broadcast" }).lean())!.detail).toMatch(/^allow BitKorra Swap to use 250 USDC/);
    // No payment notification for an approval step.
    expect(await Notification.countDocuments({ userId: ctx.user._id, type: "beryva_payment" })).toBe(0);

    // Once the network has it, the swap can be reviewed and confirmed.
    allow(ME, parseUnits("250", 6));
    expect(await createApprovalDraft(ctx.actor, { idempotencyKey: key(), amount: "250" })).toMatchObject({ ok: true, alreadyApproved: true, send: null });
    const d = await createSwapDraft(ctx.actor, { idempotencyKey: key(), from: "USDC", amount: "250" });
    if (!d.ok) throw new Error(d.message);
    const swapped = await confirmWithPin(ctx, d.send.sendId);
    if (!swapped.submitted.ok) throw new Error(swapped.submitted.message);
    expect(describeEvm(swapped.prepared.unsigned.payload as Hex)).toMatchObject({ kind: "swap", asset: "USDC", output: "ETH", recipient: ME });
  });
});

describe("the key worker", () => {
  it("refuses a swap whose minimum or kind differs from what the page showed", async () => {
    const ctx = await walletUser(JUNK());
    net.eth.set(ME.toLowerCase(), parseEther("1"));
    const d = await createSwapDraft(ctx.actor, { idempotencyKey: key(), from: "ETH", amount: "0.1" });
    if (!d.ok) throw new Error(d.message);
    const p = await prepareSend(ctx.actor, d.send.sendId);
    if (!p.ok) throw new Error(p.reason);
    const base = { asset: "ETH" as const, payload: p.prepared.unsigned.payload, intentHash: p.prepared.unsigned.intentHash };
    expect(() => signSend(ctx.browser.entropy, { ...base, expect: { to: CONTRACTS.router, amount: d.send.amount, kind: "swap", minOut: "1" } })).toThrow(SignRefusedError);
    expect(() => signSend(ctx.browser.entropy, { ...base, expect: { to: CONTRACTS.router, amount: d.send.amount } })).toThrow(SignRefusedError);
  });

  it("refuses a swap that pays out to someone else, even with a matching approval hash", async () => {
    const ctx = await walletUser(JUNK());
    const call = buildSwapCall({ from: "ETH", amountIn: parseEther("0.1"), minOut: 1n, recipient: OUTSIDE, deadline: Math.floor(Date.now() / 1000) + 600 });
    const unsigned = serializeUnsignedEvm(buildEvmCall({ call, nonce: 0, gas: 150_000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n }));
    expect(() =>
      signSend(ctx.browser.entropy, {
        asset: "ETH",
        payload: unsigned,
        intentHash: evmIntentHash(unsigned as Hex),
        expect: { to: CONTRACTS.router, amount: parseEther("0.1").toString(), kind: "swap", minOut: "1" },
      })
    ).toThrow(/doesn't pay out to your wallet/);
  });

  it("only reads approvals for BitKorra Swap's router, and router calls on the right path", async () => {
    const other = { ...CONTRACTS, router: "0x4444444444444444444444444444444444444444" as const };
    const call = buildSwapCall({ from: "ETH", amountIn: 1n, minOut: 1n, recipient: ME, deadline: 2_000_000_000 });
    const unsigned = serializeUnsignedEvm(buildEvmCall({ call, nonce: 0, gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n }));
    setSwapContractsForTests(other);
    // The same bytes are no longer a Beryva Swap call: they carry data to an unknown address.
    expect(() => describeEvm(unsigned as Hex)).toThrow();
  });
});

describe("linked outside wallets", () => {
  it("get the exact call to send; Beryl checks the wallet sent exactly that", async () => {
    const ctx = await walletUser(JUNK());
    const { LinkedWallet } = await import("@/models/beryva/LinkedWallet");
    const linked = await LinkedWallet.create({ userId: ctx.user._id, chainId: 11155111, address: OUTSIDE.toLowerCase(), isMain: true, linkedAt: new Date(), signatureType: "eoa" });
    net.eth.set(OUTSIDE.toLowerCase(), parseEther("1"));
    const d = await createSwapDraft(ctx.actor, { idempotencyKey: key(), from: "ETH", amount: "0.1", linkedWalletId: linked._id.toString() });
    if (!d.ok) throw new Error(d.message);
    expect(d.send.source).toBe("linked");
    expect(d.send.call).toMatchObject({ to: CONTRACTS.router, value: parseEther("0.1").toString() });
    expect(describeEvm(serializeUnsignedEvm(buildEvmCall({ call: { to: d.send.call!.to, data: d.send.call!.data as Hex, value: BigInt(d.send.call!.value) }, nonce: 0, gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n })) as Hex)).toMatchObject({ recipient: getAddress(OUTSIDE) });

    const good = `0x${"cd".repeat(32)}`;
    await submitExternal(ctx.actor, d.send.sendId, good);
    net.evmTxs.set(good, { from: OUTSIDE, to: CONTRACTS.router, value: parseEther("0.1"), input: d.send.call!.data as Hex, nonce: 1, blockNumber: null });
    expect(await refreshSend((await BeryvaSend.findById(d.send.sendId))!, { force: true })).toMatchObject({ status: "pending" });

    const d2 = await createSwapDraft(ctx.actor, { idempotencyKey: key(), from: "ETH", amount: "0.05", linkedWalletId: linked._id.toString() });
    if (!d2.ok) throw new Error(d2.message);
    const bad = `0x${"ef".repeat(32)}`;
    await submitExternal(ctx.actor, d2.send.sendId, bad);
    net.evmTxs.set(bad, { from: OUTSIDE, to: CONTRACTS.router, value: parseEther("0.05"), input: d.send.call!.data as Hex, nonce: 2, blockNumber: null });
    expect(await refreshSend((await BeryvaSend.findById(d2.send.sendId))!, { force: true })).toMatchObject({ status: "failed", failureReason: "mismatch" });
    expect(await WalletAuditLog.countDocuments({ userId: ctx.user._id, action: "swap_external" })).toBe(2);
  });
});

describe("history", () => {
  it("lists a swap as one line, and each side under its own asset", async () => {
    const ctx = await walletUser(JUNK());
    net.eth.set(ME.toLowerCase(), parseEther("1"));
    const d = await createSwapDraft(ctx.actor, { idempotencyKey: key(), from: "ETH", amount: "0.1" });
    if (!d.ok) throw new Error(d.message);
    await confirmWithPin(ctx, d.send.sendId);
    const all = await listHistory(ctx.actor, {});
    if (!all.ok) throw new Error(all.reason);
    expect(all.items).toHaveLength(1);
    expect(all.items[0]).toMatchObject({ kind: "swap", direction: "out", asset: "ETH", swap: { from: "ETH", to: "USDC", amountInFormatted: "0.1", final: false } });
    const usdc = await listHistory(ctx.actor, { asset: "USDC" });
    if (!usdc.ok) throw new Error(usdc.reason);
    expect(usdc.items).toHaveLength(1);
    expect(usdc.items[0]).toMatchObject({ kind: "swap", direction: "in", asset: "USDC" });
  });
});
