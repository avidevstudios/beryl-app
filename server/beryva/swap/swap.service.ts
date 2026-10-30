import { moneyBlock } from "@/server/beryva/controls";
import { Types } from "mongoose";
import { getAddress, parseUnits, type Hex } from "viem";
import { connectToDatabase } from "@/lib/mongodb";
import { BeryvaSend, type IBeryvaSend } from "@/models/beryva/BeryvaSend";
import { LinkedWallet } from "@/models/beryva/LinkedWallet";
import { hasOpenedBeryva } from "@/server/beryva/account.service";
import { checkGrant, getWallet, oid, type KeyActor } from "@/server/beryva/lock/lock.service";
import { ChainUnavailableError } from "@/server/beryva/chain-reader";
import { rateLimiter } from "@/server/lib/rate-limit";
import { sendChains, type EvmFees } from "@/server/beryva/send/chains";
import { auditSend } from "@/server/beryva/send/broadcast";
import { nextNonce } from "@/server/beryva/send/quote";
import { failSend, type SendFailure } from "@/server/beryva/send/send.service";
import { toSendView, type SendView } from "@/server/beryva/send/views";
import { getAmountOut, minimumOut, poolFee, priceImpactBps } from "@/lib/beryva/swap/amm";
import { buildApproveCall, buildSwapCall, type EvmCall } from "@/lib/beryva/tx/swap";
import { buildEvmCall, evmIntentHash, serializeUnsignedEvm } from "@/lib/beryva/tx/evm";
import { formatAmount, parseAssetAmount } from "@/lib/beryva/units";
import { walletAsset } from "@/lib/beryva/networks";
import { DAILY_WINDOW_HOURS, DRAFT_TTL_MINUTES, GAS_PADDING_PERCENT } from "@/lib/beryva/send-config";
import {
  APPROVE_GAS_ESTIMATE,
  PRICE_IMPACT,
  RESERVES_CACHE_SECONDS,
  SLIPPAGE,
  SWAP_DEADLINE_MINUTES,
  SWAP_GAS_ESTIMATE,
  SWAP_LIMITS,
  SWAP_RATE_LIMITS,
  otherSide,
  swapContracts,
  type SwapAsset,
} from "@/lib/beryva/swap-config";

/**
 * Phase I-6: Beryva Swap in the app (ETH and test USDC on Sepolia, through
 * Beryva's own pool: contracts/, docs/contracts.md).
 *
 * A swap is a send of a special kind: it goes through the same review,
 * Beryva lock (bound to the exact transaction), key worker checks, relay,
 * status and history as an I-5 send (send.service.ts). This file adds:
 *
 * - quoteSwap: a live quote from the pool's reserves, with the same maths
 *   as the contract (lib/beryva/swap/amm.ts): what comes out, the minimum
 *   after slippage, the price impact, the pool fee and the network fee,
 *   and whether USDC needs its approval first.
 * - createApprovalDraft: USDC's approve(router, amount), for exactly the
 *   swap's amount, as its own transaction (confirmed with the lock too).
 * - createSwapDraft: the swap, after checking limits, balances, the
 *   approval and the price impact. The minimum out is fixed here and never
 *   changes afterwards: if the price moves past it, the network refuses to
 *   estimate the swap and the person gets a new quote, instead of a
 *   transaction that would revert and still cost a fee.
 * - rebuildSwapStep: a fresh unsigned transaction for the confirm page
 *   (fees, nonce, deadline), with the same amounts.
 *
 * Linked wallets get the exact call to send from their own wallet instead.
 */
export interface SwapQuoteView {
  from: SwapAsset;
  to: SwapAsset;
  amountIn: string;
  amountInFormatted: string;
  quotedOut: string;
  quotedOutFormatted: string;
  minOut: string;
  minOutFormatted: string;
  slippageBps: number;
  priceImpactBps: number;
  impact: "low" | "warn" | "high" | "blocked";
  /** "1 ETH ≈ 2,500.12 USDC" at the pool's current price. */
  rate: string;
  poolFeeFormatted: string;
  networkFee: { estimatedFormatted: string; maxFormatted: string; symbol: "ETH" };
  needsApproval: boolean;
  balances: { fromFormatted: string; ethFormatted: string };
  /** Why it can't go ahead as it is (null when it can). */
  problem: string | null;
  limits: { perSwap: string; daily: string; leftToday: string };
  pool: { reserveInFormatted: string; reserveOutFormatted: string };
  quotedAt: string;
}

export interface SwapInput {
  from: SwapAsset;
  amount: string;
  slippageBps?: number;
  linkedWalletId?: string;
}

const fmt = (asset: SwapAsset, amount: bigint, digits = 6) => formatAmount(amount, walletAsset(asset)!.decimals, digits);
const fmtWithSymbol = (asset: SwapAsset, amount: bigint, digits = 6) => `${fmt(asset, amount, digits)} ${asset}`;

// ---------------------------------------------------------------------------
// The pool

let reservesCache: { at: number; pair: string; value: { eth: bigint; usdc: bigint } } | null = null;

/** The pool's ETH (WETH) and USDC reserves, cached a few seconds. */
export async function poolReserves(): Promise<{ eth: bigint; usdc: bigint }> {
  const c = swapContracts();
  if (!c) throw new Error("BitKorra Swap isn't deployed.");
  if (reservesCache && reservesCache.pair === c.pair && Date.now() - reservesCache.at < RESERVES_CACHE_SECONDS * 1000) return reservesCache.value;
  const r = await sendChains().evm.pairReserves(c.pair);
  const wethIs0 = getAddress(r.token0) === getAddress(c.weth);
  const value = wethIs0 ? { eth: r.reserve0, usdc: r.reserve1 } : { eth: r.reserve1, usdc: r.reserve0 };
  reservesCache = { at: Date.now(), pair: c.pair, value };
  return value;
}

export function clearReservesCacheForTests() {
  reservesCache = null;
}

function impactLevel(bps: number): SwapQuoteView["impact"] {
  if (bps > PRICE_IMPACT.maxBps) return "blocked";
  if (bps >= PRICE_IMPACT.highBps) return "high";
  if (bps >= PRICE_IMPACT.warnBps) return "warn";
  return "low";
}

// ---------------------------------------------------------------------------
// Limits

export function swapLimitsFor(asset: SwapAsset): { perSwap: bigint; daily: bigint } {
  const d = walletAsset(asset)!.decimals;
  return { perSwap: parseUnits(SWAP_LIMITS[asset].perSwap, d), daily: parseUnits(SWAP_LIMITS[asset].daily, d) };
}

/** What this user swapped from this asset in the last 24 hours (everything that didn't fail or get cancelled). */
export async function swappedToday(userId: Types.ObjectId, asset: SwapAsset, excludeId?: Types.ObjectId): Promise<bigint> {
  await connectToDatabase();
  const since = new Date(Date.now() - DAILY_WINDOW_HOURS * 60 * 60 * 1000);
  const rows = await BeryvaSend.find({
    userId,
    kind: "swap",
    asset,
    status: { $in: ["broadcasting", "pending", "confirmed"] },
    broadcastAt: { $gte: since },
    ...(excludeId ? { _id: { $ne: excludeId } } : {}),
  })
    .select("amount")
    .lean();
  return rows.reduce((sum, r) => sum + BigInt(r.amount), 0n);
}

export function swapLimitMessage(asset: SwapAsset, kind: "perSwap" | "daily", used = 0n): string {
  if (kind === "perSwap") return `You can swap up to ${SWAP_LIMITS[asset].perSwap} ${asset} at a time. Swap less, or split it into more than one swap.`;
  const left = swapLimitsFor(asset).daily - used;
  const leftText = left > 0n ? ` You can still swap ${fmt(asset, left, 18)} ${asset} today.` : " Try again tomorrow.";
  return `That goes over your daily swap limit of ${SWAP_LIMITS[asset].daily} ${asset} (any 24 hours).${leftText}`;
}

async function swapLimited(key: keyof typeof SWAP_RATE_LIMITS, userId: string): Promise<SendFailure | null> {
  const { limit, windowSeconds } = SWAP_RATE_LIMITS[key];
  const result = await rateLimiter.consume(`beryva-swap-${key}:${userId}`, limit, windowSeconds);
  return result.allowed ? null : failSend("rate_limited", undefined, { resetAt: result.resetAt });
}

// ---------------------------------------------------------------------------
// Fees

interface GasQuote {
  gas: bigint;
  fees: EvmFees;
  /** Likely and most the network fee can be, in wei. */
  estimated: bigint;
  max: bigint;
}

function gasQuote(estimate: bigint, fees: EvmFees): GasQuote {
  const gas = (estimate * (100n + GAS_PADDING_PERCENT)) / 100n;
  const max = gas * fees.maxFeePerGas;
  const likely = estimate * (fees.baseFeePerGas + fees.maxPriorityFeePerGas);
  return { gas, fees, estimated: likely < max ? likely : max, max };
}

/** The network's gas estimate for this call from this address; throws ChainUnavailableError when it can't (or it would revert). */
async function estimateCall(from: string, call: EvmCall): Promise<bigint> {
  return sendChains().evm.estimateGas({ from, to: call.to, data: call.data, value: call.value });
}

// ---------------------------------------------------------------------------
// Who swaps

type Swapper = { ok: true; from: string; linkedWalletId: Types.ObjectId | null } | SendFailure;

async function swapper(actor: KeyActor, linkedWalletId: string | undefined): Promise<Swapper> {
  if (!(await hasOpenedBeryva(actor.userId))) return failSend("not_opened");
  const wallet = await getWallet(actor.userId);
  if (wallet && !(await checkGrant(actor.userId, actor.sessionId))) return failSend("locked");
  if (linkedWalletId) {
    if (!Types.ObjectId.isValid(linkedWalletId)) return failSend("linked_unknown");
    const linked = await LinkedWallet.findOne({ _id: oid(linkedWalletId), userId: oid(actor.userId) }).lean();
    if (!linked) return failSend("linked_unknown");
    return { ok: true, from: getAddress(linked.address), linkedWalletId: linked._id };
  }
  if (!wallet) return failSend("no_wallet");
  return { ok: true, from: getAddress(wallet.addresses.evm), linkedWalletId: null };
}

// ---------------------------------------------------------------------------
// The quote

interface Computed {
  from: SwapAsset;
  to: SwapAsset;
  amountIn: bigint;
  out: bigint;
  minOut: bigint;
  slippageBps: number;
  impactBps: number;
  reserveIn: bigint;
  reserveOut: bigint;
}

type ComputeResult = { ok: true; c: Computed } | SendFailure;

async function compute(input: SwapInput): Promise<ComputeResult> {
  if (!swapContracts()) return failSend("swap_unavailable");
  const from = input.from;
  const to = otherSide(from);
  const slippageBps = input.slippageBps ?? SLIPPAGE.defaultBps;
  if (!Number.isInteger(slippageBps) || slippageBps < SLIPPAGE.minBps || slippageBps > SLIPPAGE.maxBps) {
    return failSend("bad_input", `Slippage must be between ${SLIPPAGE.minBps / 100}% and ${SLIPPAGE.maxBps / 100}%.`);
  }
  const parsed = parseAssetAmount(input.amount, walletAsset(from)!.decimals);
  if (!parsed.ok) return failSend("bad_input", parsed.message);
  const amountIn = parsed.amount;
  const reserves = await poolReserves();
  const [reserveIn, reserveOut] = from === "ETH" ? [reserves.eth, reserves.usdc] : [reserves.usdc, reserves.eth];
  if (reserveIn === 0n || reserveOut === 0n) return failSend("no_liquidity");
  const out = getAmountOut(amountIn, reserveIn, reserveOut);
  if (out === 0n) return failSend("too_small", `That's too little ${from} to swap. Try a larger amount.`);
  return { ok: true, c: { from, to, amountIn, out, minOut: minimumOut(out, slippageBps), slippageBps, impactBps: priceImpactBps(amountIn, reserveIn), reserveIn, reserveOut } };
}

function rateText(c: Computed): string {
  // The pool's price for one whole coin of the input (no fee, no impact).
  const one = 10n ** BigInt(walletAsset(c.from)!.decimals);
  const perOne = (one * c.reserveOut) / c.reserveIn;
  return `1 ${c.from} ≈ ${fmt(c.to, perOne, c.to === "USDC" ? 2 : 8)} ${c.to}`;
}

export async function quoteSwap(actor: KeyActor, input: SwapInput): Promise<{ ok: true; quote: SwapQuoteView } | SendFailure> {
  const denied = await swapLimited("quote", actor.userId);
  if (denied) return denied;
  const who = await swapper(actor, input.linkedWalletId);
  if (!who.ok) return who;
  try {
    const computed = await compute(input);
    if (!computed.ok) return computed;
    const c = computed.c;
    const contracts = swapContracts()!;
    const evm = sendChains().evm;
    const usdc = walletAsset("USDC")!.tokenAddress!;
    const [fees, ethBalance, usdcBalance, allowance, used] = await Promise.all([
      evm.fees(),
      evm.nativeBalance(who.from),
      evm.tokenBalance(usdc, who.from),
      c.from === "USDC" ? evm.allowance(usdc, who.from, contracts.router) : Promise.resolve(0n),
      swappedToday(oid(actor.userId), c.from),
    ]);
    const needsApproval = c.from === "USDC" && allowance < c.amountIn;
    const fromBalance = c.from === "ETH" ? ethBalance : usdcBalance;

    // The network's estimate when it can run the swap now; a typical figure otherwise.
    let estimate = SWAP_GAS_ESTIMATE;
    if (!needsApproval && fromBalance >= c.amountIn) {
      const call = buildSwapCall({ from: c.from, amountIn: c.amountIn, minOut: c.minOut, recipient: who.from, deadline: deadline() });
      estimate = await estimateCall(who.from, call).catch(() => SWAP_GAS_ESTIMATE);
    }
    const gas = gasQuote(estimate + (needsApproval ? APPROVE_GAS_ESTIMATE : 0n), fees);

    const limits = swapLimitsFor(c.from);
    const left = limits.daily - used > 0n ? limits.daily - used : 0n;
    const impact = impactLevel(c.impactBps);
    let problem: string | null = null;
    if (impact === "blocked") problem = impactMessage(c.impactBps);
    else if (c.amountIn > limits.perSwap) problem = swapLimitMessage(c.from, "perSwap");
    else if (used + c.amountIn > limits.daily) problem = swapLimitMessage(c.from, "daily", used);
    else if (c.from === "ETH" && c.amountIn + gas.max > ethBalance) problem = `That's more than you have. You have ${fmtWithSymbol("ETH", ethBalance, 8)}, and this needs up to ${fmtWithSymbol("ETH", c.amountIn + gas.max, 8)} with the network fee.`;
    else if (c.from === "USDC" && c.amountIn > usdcBalance) problem = `That's more than you have. You have ${fmtWithSymbol("USDC", usdcBalance)}.`;
    else if (c.from === "USDC" && gas.max > ethBalance) problem = `Swapping costs a network fee in Sepolia ETH, up to ${fmtWithSymbol("ETH", gas.max, 8)}. You have ${fmtWithSymbol("ETH", ethBalance, 8)}.`;

    return {
      ok: true,
      quote: {
        from: c.from,
        to: c.to,
        amountIn: c.amountIn.toString(),
        amountInFormatted: fmt(c.from, c.amountIn, 18),
        quotedOut: c.out.toString(),
        quotedOutFormatted: fmt(c.to, c.out),
        minOut: c.minOut.toString(),
        minOutFormatted: fmt(c.to, c.minOut),
        slippageBps: c.slippageBps,
        priceImpactBps: c.impactBps,
        impact,
        rate: rateText(c),
        poolFeeFormatted: fmtWithSymbol(c.from, poolFee(c.amountIn), 8),
        networkFee: { estimatedFormatted: fmt("ETH", gas.estimated, 9), maxFormatted: fmt("ETH", gas.max, 9), symbol: "ETH" },
        needsApproval,
        balances: { fromFormatted: fmt(c.from, fromBalance, 8), ethFormatted: fmt("ETH", ethBalance, 8) },
        problem,
        limits: { perSwap: SWAP_LIMITS[c.from].perSwap, daily: SWAP_LIMITS[c.from].daily, leftToday: fmt(c.from, left, 18) },
        pool: { reserveInFormatted: fmt(c.from, c.reserveIn, 4), reserveOutFormatted: fmt(c.to, c.reserveOut, 4) },
        quotedAt: new Date().toISOString(),
      },
    };
  } catch (err) {
    if (err instanceof ChainUnavailableError) return failSend("chain_unavailable", err.message);
    throw err;
  }
}

function impactMessage(bps: number): string {
  return `This swap would move the pool's price by ${(bps / 100).toFixed(2)}%, more than the ${PRICE_IMPACT.maxBps / 100}% allowed. The test pool is small: swap a smaller amount.`;
}

function deadline(): number {
  return Math.floor(Date.now() / 1000) + SWAP_DEADLINE_MINUTES * 60;
}

// ---------------------------------------------------------------------------
// Drafts

export interface SwapDraftInput extends SwapInput {
  idempotencyKey: string;
}

async function existing(userId: string, idempotencyKey: string, kind: "swap" | "approve"): Promise<IBeryvaSend | null> {
  await connectToDatabase();
  return BeryvaSend.findOne({ userId: oid(userId), idempotencyKey, kind });
}

async function buildUnsigned(userId: Types.ObjectId, from: string, call: EvmCall, gas: GasQuote, excludeSendId?: Types.ObjectId) {
  const nonce = await nextNonce(userId, from, excludeSendId);
  const unsigned = serializeUnsignedEvm(buildEvmCall({ call, nonce, gas: gas.gas, maxFeePerGas: gas.fees.maxFeePerGas, maxPriorityFeePerGas: gas.fees.maxPriorityFeePerGas }));
  return { payload: unsigned, intentHash: evmIntentHash(unsigned as Hex), preparedAt: new Date(), nonce, lastValidBlockHeight: null };
}

const callView = (call: EvmCall) => ({ to: call.to, data: call.data, value: call.value.toString() });

/** USDC's approval for exactly `amount`, before a USDC → ETH swap. Answers `alreadyApproved` when the allowance is already enough. */
export async function createApprovalDraft(
  actor: KeyActor,
  input: { idempotencyKey: string; amount: string; linkedWalletId?: string }
): Promise<{ ok: true; send: SendView | null; alreadyApproved: boolean } | SendFailure> {
  const denied = await swapLimited("approval", actor.userId);
  if (denied) return denied;
  const who = await swapper(actor, input.linkedWalletId);
  if (!who.ok) return who;
  const blocked = await moneyBlock(actor.userId, "swaps");
  if (blocked) return { ok: false, reason: blocked.code, message: blocked.message };
  const again = await existing(actor.userId, input.idempotencyKey, "approve");
  if (again) return { ok: true, send: await toSendView(again), alreadyApproved: false };
  const contracts = swapContracts();
  if (!contracts) return failSend("swap_unavailable");
  const parsed = parseAssetAmount(input.amount, walletAsset("USDC")!.decimals);
  if (!parsed.ok) return failSend("bad_input", parsed.message);
  const amount = parsed.amount;
  if (amount > swapLimitsFor("USDC").perSwap) return failSend("limit_per_swap", swapLimitMessage("USDC", "perSwap"));

  try {
    const evm = sendChains().evm;
    const usdc = walletAsset("USDC")!.tokenAddress!;
    const [allowance, fees, ethBalance, usdcBalance] = await Promise.all([evm.allowance(usdc, who.from, contracts.router), evm.fees(), evm.nativeBalance(who.from), evm.tokenBalance(usdc, who.from)]);
    if (allowance >= amount) return { ok: true, send: null, alreadyApproved: true };
    if (amount > usdcBalance) return failSend("insufficient", `That's more than you have. You have ${fmtWithSymbol("USDC", usdcBalance)}.`);
    const call = buildApproveCall(amount);
    const gas = gasQuote(await estimateCall(who.from, call).catch(() => APPROVE_GAS_ESTIMATE), fees);
    if (gas.max > ethBalance) return failSend("needs_gas", `Approving USDC costs a network fee in Sepolia ETH, up to ${fmtWithSymbol("ETH", gas.max, 8)}. You have ${fmtWithSymbol("ETH", ethBalance, 8)}.`);
    const me = oid(actor.userId);
    const send = await createRow(actor, {
      userId: me,
      idempotencyKey: input.idempotencyKey,
      kind: "approve",
      source: who.linkedWalletId ? "linked" : "beryva",
      linkedWalletId: who.linkedWalletId,
      asset: "USDC",
      network: "sepolia",
      fromAddress: who.from,
      toAddress: getAddress(contracts.router),
      recipient: { via: "address", userId: null },
      amount: amount.toString(),
      max: false,
      fee: { estimated: gas.estimated.toString(), max: gas.max.toString(), speed: null, rate: null },
      unsigned: who.linkedWalletId ? null : await buildUnsigned(me, who.from, call, gas),
      call: who.linkedWalletId ? callView(call) : null,
      swap: null,
      firstToAddress: false,
      status: "draft",
      confirmations: 0,
      chat: null,
      expiresAt: new Date(Date.now() + DRAFT_TTL_MINUTES * 60_000),
    });
    if (!send.ok) return send;
    return { ok: true, send: await toSendView(send.send), alreadyApproved: false };
  } catch (err) {
    if (err instanceof ChainUnavailableError) return failSend("chain_unavailable", err.message);
    throw err;
  }
}

export async function createSwapDraft(actor: KeyActor, input: SwapDraftInput): Promise<{ ok: true; send: SendView; reused: boolean } | SendFailure> {
  const denied = await swapLimited("draft", actor.userId);
  if (denied) return denied;
  const who = await swapper(actor, input.linkedWalletId);
  if (!who.ok) return who;
  // Phase A-1: kill switches and frozen accounts.
  const blocked = await moneyBlock(actor.userId, "swaps");
  if (blocked) return { ok: false, reason: blocked.code, message: blocked.message };
  const again = await existing(actor.userId, input.idempotencyKey, "swap");
  if (again) return { ok: true, send: await toSendView(again), reused: true };

  try {
    const computed = await compute(input);
    if (!computed.ok) return computed;
    const c = computed.c;
    const me = oid(actor.userId);
    if (impactLevel(c.impactBps) === "blocked") return failSend("impact_too_high", impactMessage(c.impactBps));
    const limits = swapLimitsFor(c.from);
    if (c.amountIn > limits.perSwap) return failSend("limit_per_swap", swapLimitMessage(c.from, "perSwap"));
    const used = await swappedToday(me, c.from);
    if (used + c.amountIn > limits.daily) return failSend("limit_daily_swap", swapLimitMessage(c.from, "daily", used));

    const contracts = swapContracts()!;
    const evm = sendChains().evm;
    const usdc = walletAsset("USDC")!.tokenAddress!;
    const [fees, ethBalance, usdcBalance, allowance] = await Promise.all([
      evm.fees(),
      evm.nativeBalance(who.from),
      evm.tokenBalance(usdc, who.from),
      c.from === "USDC" ? evm.allowance(usdc, who.from, contracts.router) : Promise.resolve(0n),
    ]);
    if (c.from === "USDC") {
      if (c.amountIn > usdcBalance) return failSend("insufficient", `That's more than you have. You have ${fmtWithSymbol("USDC", usdcBalance)}.`);
      if (allowance < c.amountIn) return failSend("approval_needed");
    }
    const call = buildSwapCall({ from: c.from, amountIn: c.amountIn, minOut: c.minOut, recipient: who.from, deadline: deadline() });
    if (c.from === "ETH" && c.amountIn > ethBalance) return failSend("insufficient", `That's more than you have. You have ${fmtWithSymbol("ETH", ethBalance, 8)}.`);
    let estimate: bigint;
    try {
      estimate = await estimateCall(who.from, call);
    } catch {
      return failSend("price_moved");
    }
    const gas = gasQuote(estimate, fees);
    const ethNeeded = (c.from === "ETH" ? c.amountIn : 0n) + gas.max;
    if (ethNeeded > ethBalance) {
      return c.from === "ETH"
        ? failSend("insufficient", `That's more than you have. You have ${fmtWithSymbol("ETH", ethBalance, 8)}, and this needs up to ${fmtWithSymbol("ETH", ethNeeded, 8)} with the network fee.`)
        : failSend("needs_gas", `Swapping costs a network fee in Sepolia ETH, up to ${fmtWithSymbol("ETH", gas.max, 8)}. You have ${fmtWithSymbol("ETH", ethBalance, 8)}.`);
    }

    const created = await createRow(actor, {
      userId: me,
      idempotencyKey: input.idempotencyKey,
      kind: "swap",
      source: who.linkedWalletId ? "linked" : "beryva",
      linkedWalletId: who.linkedWalletId,
      asset: c.from,
      network: "sepolia",
      fromAddress: who.from,
      toAddress: getAddress(contracts.router),
      recipient: { via: "address", userId: null },
      amount: c.amountIn.toString(),
      max: false,
      fee: { estimated: gas.estimated.toString(), max: gas.max.toString(), speed: null, rate: null },
      unsigned: who.linkedWalletId ? null : await buildUnsigned(me, who.from, call, gas),
      call: who.linkedWalletId ? callView(call) : null,
      swap: {
        from: c.from,
        to: c.to,
        amountIn: c.amountIn.toString(),
        quotedOut: c.out.toString(),
        minOut: c.minOut.toString(),
        slippageBps: c.slippageBps,
        priceImpactBps: c.impactBps,
        reserveIn: c.reserveIn.toString(),
        reserveOut: c.reserveOut.toString(),
        actualOut: null,
      },
      firstToAddress: false,
      status: "draft",
      confirmations: 0,
      chat: null,
      expiresAt: new Date(Date.now() + DRAFT_TTL_MINUTES * 60_000),
    });
    if (!created.ok) return created;
    return { ok: true, send: await toSendView(created.send), reused: created.reused };
  } catch (err) {
    if (err instanceof ChainUnavailableError) return failSend("chain_unavailable", err.message);
    throw err;
  }
}

async function createRow(actor: KeyActor, fields: Record<string, unknown>): Promise<{ ok: true; send: IBeryvaSend; reused: boolean } | SendFailure> {
  try {
    const send = await BeryvaSend.create(fields);
    await auditSend({ userId: actor.userId, action: "swap_created", context: actor.context, send });
    return { ok: true, send, reused: false };
  } catch (err) {
    if ((err as { code?: number }).code === 11000) {
      const again = await BeryvaSend.findOne({ userId: oid(actor.userId), idempotencyKey: fields.idempotencyKey as string });
      if (again && again.kind === fields.kind) return { ok: true, send: again, reused: true };
      if (again) return failSend("bad_input");
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// The confirm page: a fresh transaction with the same amounts

export type RebuildResult =
  | { ok: true; unsigned: NonNullable<IBeryvaSend["unsigned"]>; fee: { estimated: string; max: string } }
  | SendFailure;

/** A new unsigned transaction for an approval or swap draft: fresh fees, nonce and deadline; the amounts and minimum stay as reviewed. */
export async function rebuildSwapStep(send: IBeryvaSend): Promise<RebuildResult> {
  if (!swapContracts()) return failSend("swap_unavailable");
  const evm = sendChains().evm;
  let call: EvmCall;
  let fallback: bigint;
  if (send.kind === "approve") {
    call = buildApproveCall(BigInt(send.amount));
    fallback = APPROVE_GAS_ESTIMATE;
  } else {
    const s = send.swap!;
    if (s.from === "USDC") {
      const allowance = await evm.allowance(walletAsset("USDC")!.tokenAddress!, send.fromAddress, swapContracts()!.router);
      if (allowance < BigInt(s.amountIn)) return failSend("approval_needed");
    }
    call = buildSwapCall({ from: s.from, amountIn: BigInt(s.amountIn), minOut: BigInt(s.minOut), recipient: send.fromAddress, deadline: deadline() });
    fallback = 0n;
  }
  const fees = await evm.fees();
  let estimate: bigint;
  try {
    estimate = await estimateCall(send.fromAddress, call);
  } catch {
    if (fallback === 0n) return failSend("price_moved");
    estimate = fallback;
  }
  const gas = gasQuote(estimate, fees);
  const balance = await evm.nativeBalance(send.fromAddress);
  const ethNeeded = (send.kind === "swap" && send.swap!.from === "ETH" ? BigInt(send.amount) : 0n) + gas.max;
  if (ethNeeded > balance) return failSend("needs_gas", `This needs up to ${fmtWithSymbol("ETH", ethNeeded, 8)} with the network fee, and you have ${fmtWithSymbol("ETH", balance, 8)}.`);
  return {
    ok: true,
    unsigned: await buildUnsigned(send.userId, send.fromAddress, call, gas, send._id),
    fee: { estimated: gas.estimated.toString(), max: gas.max.toString() },
  };
}
