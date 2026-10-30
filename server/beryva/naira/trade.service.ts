import { moneyBlock } from "@/server/beryva/controls";
import { Types } from "mongoose";
import { formatUnits } from "viem";
import { connectToDatabase } from "@/lib/mongodb";
import { BeryvaSend, type IBeryvaSend } from "@/models/beryva/BeryvaSend";
import { NairaOperation, type INairaOperation } from "@/models/beryva/naira/NairaOperation";
import { cryptoDesk } from "@/server/beryva/naira/providers";
import type { DeskQuote, TradeSide } from "@/server/beryva/naira/providers/types";
import { LEDGER, postJournal, userBalance } from "@/server/beryva/naira/ledger";
import { kycStatus } from "@/server/beryva/naira/kyc.service";
import { outflowRefusal, tradeRefusal } from "@/server/beryva/naira/checks";
import { nairaIntentHash } from "@/server/beryva/naira/approval";
import { auditNaira, failNaira, nairaAccess, nairaLimited, oid, SYSTEM_CONTEXT, type NairaFailure } from "@/server/beryva/naira/common";
import { notifyNaira } from "@/server/beryva/naira/notify";
import { toNairaView, type NairaOpView } from "@/server/beryva/naira/views";
import { nairaAccountOf } from "@/server/beryva/naira/account.service";
import { deliverFromTreasury, treasuryAddressFor, treasuryBalance, treasuryReady, TreasuryError } from "@/server/beryva/naira/treasury";
import { createDraft } from "@/server/beryva/send/send.service";
import { refreshSend } from "@/server/beryva/send/tracker";
import { getWallet, type KeyActor } from "@/server/beryva/lock/lock.service";
import { parseNaira, formatNaira } from "@/lib/beryva/naira/money";
import { parseAssetAmount } from "@/lib/beryva/units";
import { addressForAsset, walletAsset } from "@/lib/beryva/networks";
import { MIN_TRADE, TRADE_MIN_TIER, type TradeAsset } from "@/lib/beryva/naira/config";

/**
 * Phase I-7: buying and selling crypto with naira, through the crypto desk
 * (simulated until Busha), with the on-chain part on test networks through
 * Beryva's test treasury (server/beryva/naira/treasury.ts).
 *
 * Buy: a live quote (rate, fee, what you get, a 60-second timer), the
 * review, the Beryva lock (naira key page, bound to the quote), then the
 * naira moves to "trades in flight" and the treasury sends the coins to
 * your Beryva wallet. Confirmed on chain: done. Failed: naira and fee back.
 *
 * Sell: the same quote and review, then a crypto send from your Beryva
 * wallet to the treasury, confirmed with the Beryva lock on the usual send
 * key page (the send expires with the quote). Naira is credited once that
 * send confirms on chain.
 *
 * Needs Tier 2. USDT is shown as coming later: Beryva has no USDT on its
 * test networks.
 */
export interface TradeQuoteView {
  side: TradeSide;
  asset: TradeAsset;
  rate: number;
  rateFormatted: string;
  /** Kobo. Buy: what you pay in total (amount plus fee). Sell: what you get after the fee. */
  naira: number;
  nairaFormatted: string;
  fee: number;
  feeFormatted: string;
  crypto: string;
  cryptoFormatted: string;
  expiresAt: string;
  provider: string;
}

function quoteView(q: DeskQuote): TradeQuoteView {
  const meta = walletAsset(q.asset)!;
  const naira = q.side === "buy" ? q.naira + q.fee : q.naira - q.fee;
  return {
    side: q.side,
    asset: q.asset,
    rate: q.rate,
    rateFormatted: `${formatNaira(q.rate)} per ${q.asset}`,
    naira,
    nairaFormatted: formatNaira(naira),
    fee: q.fee,
    feeFormatted: formatNaira(q.fee),
    crypto: q.crypto.toString(),
    cryptoFormatted: trimUnits(formatUnits(q.crypto, meta.decimals), 8),
    expiresAt: q.expiresAt.toISOString(),
    provider: cryptoDesk().info.label,
  };
}

function trimUnits(s: string, max: number): string {
  const [w, f = ""] = s.split(".");
  const frac = f.slice(0, max).replace(/0+$/, "");
  return frac ? `${w}.${frac}` : w!;
}

type QuoteInput = { side: TradeSide; asset: TradeAsset; amount: string };

/** The amount typed: naira to spend (buy) or coins to sell. */
function parseTradeAmount(input: QuoteInput): { ok: true; naira?: number; crypto?: bigint } | NairaFailure {
  if (input.side === "buy") {
    const n = parseNaira(input.amount);
    if (!n.ok) return failNaira("bad_input", n.message);
    if (n.kobo < MIN_TRADE) return failNaira("too_small", `The least you can buy is ${formatNaira(MIN_TRADE)}.`);
    return { ok: true, naira: n.kobo };
  }
  const c = parseAssetAmount(input.amount, walletAsset(input.asset)!.decimals);
  if (!c.ok) return failNaira("bad_input", c.message);
  return { ok: true, crypto: c.amount };
}

async function firmQuote(input: QuoteInput): Promise<{ ok: true; quote: DeskQuote } | NairaFailure> {
  const amount = parseTradeAmount(input);
  if (!amount.ok) return amount;
  const q = await cryptoDesk().quote({ side: input.side, asset: input.asset, naira: amount.naira, crypto: amount.crypto });
  if (!q.ok) {
    if (q.reason === "unavailable") return failNaira("quotes_unavailable");
    return failNaira("too_small", `That's below the smallest trade of ${formatNaira(MIN_TRADE)}.`);
  }
  const { ok: _ok, ...quote } = q;
  return { ok: true, quote };
}

/** A buy can only be quoted while the test treasury holds the coins. */
async function treasuryCovers(q: DeskQuote): Promise<NairaFailure | null> {
  if (q.side !== "buy") return null;
  const held = await treasuryBalance(q.asset);
  if (held === null) return failNaira("provider_unavailable", "Couldn't check BitKorra's test treasury on its network. Try again in a minute.");
  if (held < q.crypto) {
    const meta = walletAsset(q.asset)!;
    return failNaira("treasury_low", `BitKorra's test treasury only has ${trimUnits(formatUnits(held, meta.decimals), 8)} ${q.asset} right now. Buy less, or try later.`);
  }
  return null;
}

async function tradeAccess(actor: KeyActor): Promise<{ ok: true; tier: 2 | 3 } | NairaFailure> {
  const access = await nairaAccess(actor);
  if (access) return access;
  if (!treasuryReady()) return failNaira("treasury_unavailable");
  const status = await kycStatus(actor.userId);
  if (status.tier < TRADE_MIN_TIER) return failNaira("tier_required", "Buying and selling crypto needs Tier 2: verify your BVN or NIN and take a selfie.");
  if (!(await nairaAccountOf(actor.userId))) return failNaira("no_account");
  return { ok: true, tier: status.tier as 2 | 3 };
}

export async function liveQuote(actor: KeyActor, input: QuoteInput): Promise<{ ok: true; quote: TradeQuoteView } | NairaFailure> {
  const denied = await nairaLimited("quote", actor.userId);
  if (denied) return denied;
  const access = await tradeAccess(actor);
  if (!access.ok) return access;
  const q = await firmQuote(input);
  if (!q.ok) return q;
  const short = await treasuryCovers(q.quote);
  if (short) return short;
  return { ok: true, quote: quoteView(q.quote) };
}

export type TradeDraftResult = { ok: true; op: NairaOpView; quote: TradeQuoteView; sendId: string | null; reused?: boolean } | NairaFailure;

export async function draftTrade(actor: KeyActor, input: QuoteInput & { idempotencyKey: string }): Promise<TradeDraftResult> {
  const denied = await nairaLimited("order", actor.userId);
  if (denied) return denied;
  const me = oid(actor.userId);
  const existing = await NairaOperation.findOne({ userId: me, idempotencyKey: input.idempotencyKey });
  if (existing?.trade) {
    const t = existing.trade;
    const quote = quoteView({ quoteId: t.quoteId, side: t.side, asset: t.asset, rate: t.rate, naira: t.side === "buy" ? existing.amount : existing.amount + existing.fee, fee: existing.fee, crypto: BigInt(t.cryptoAmount), expiresAt: t.quoteExpiresAt });
    return { ok: true, op: await toNairaView(me, existing), quote, sendId: t.sendId?.toString() ?? null, reused: true };
  }
  // Phase A-1: kill switches and frozen accounts, before anything else is checked.
  const blocked = await moneyBlock(me, "trades");
  if (blocked) return failNaira(blocked.code, blocked.message);
  const access = await tradeAccess(actor);
  if (!access.ok) return access;
  const q = await firmQuote(input);
  if (!q.ok) return q;
  const quote = q.quote;
  const short = await treasuryCovers(quote);
  if (short) return short;
  const refusedTrade = await tradeRefusal({ userId: me, tier: access.tier, naira: quote.naira });
  if (refusedTrade) return failNaira(refusedTrade.code, refusedTrade.message);

  const wallet = await getWallet(actor.userId);
  if (!wallet) return failNaira("no_wallet");
  const treasuryAddress = treasuryAddressFor(input.asset)!;

  if (quote.side === "buy") {
    const total = quote.naira + quote.fee;
    const balance = await userBalance(me);
    if (total > balance) return failNaira("insufficient", `That needs ${formatNaira(total)} with the fee, and your naira balance is ${formatNaira(balance)}.`);
    const refused = await outflowRefusal({ userId: me, tier: access.tier, amount: quote.naira, sessionId: actor.sessionId, trade: true });
    if (refused) return failNaira(refused.code, refused.message);
  }

  const _id = new Types.ObjectId();
  const draft = {
    _id,
    userId: me,
    idempotencyKey: input.idempotencyKey,
    kind: quote.side,
    status: "draft" as const,
    // Buy: the naira spent (the fee on top). Sell: the naira credited (the fee already taken off).
    amount: quote.side === "buy" ? quote.naira : quote.naira - quote.fee,
    fee: quote.fee,
    trade: {
      side: quote.side,
      asset: quote.asset,
      rate: quote.rate,
      cryptoAmount: quote.crypto.toString(),
      quoteId: quote.quoteId,
      quoteExpiresAt: quote.expiresAt,
      providerOrderId: null,
      sendId: null as Types.ObjectId | null,
      toAddress: quote.side === "buy" ? addressForAsset(wallet.addresses, quote.asset) : treasuryAddress,
    },
    provider: cryptoDesk().info.name,
    expiresAt: quote.expiresAt,
  };
  const intentHash = nairaIntentHash({ ...draft, counterpartyUserId: null, bank: null });
  let op: INairaOperation;
  try {
    op = await NairaOperation.create({ ...draft, intentHash });
  } catch (err) {
    if ((err as { code?: number }).code === 11000) return draftTrade(actor, input);
    throw err;
  }

  let sendId: string | null = null;
  if (quote.side === "sell") {
    // The crypto leg: a send from the Beryva wallet to the treasury, confirmed with the Beryva lock on the send key page.
    const send = await createDraft(actor, {
      idempotencyKey: `sell:${op._id.toString()}`,
      asset: quote.asset,
      to: { kind: "address", value: treasuryAddress },
      amount: formatUnits(quote.crypto, walletAsset(quote.asset)!.decimals),
    });
    if (!send.ok) {
      await NairaOperation.updateOne({ _id: op._id }, { $set: { status: "cancelled", failureReason: "send_cancelled" } });
      return failNaira("insufficient", send.message);
    }
    sendId = send.send.sendId;
    // The send can't be confirmed after the quote runs out.
    await BeryvaSend.updateOne({ _id: oid(sendId) }, { $set: { naira: { opId: op._id, role: "sell" }, expiresAt: quote.expiresAt } });
    try {
      const order = await cryptoDesk().placeOrder(quote);
      op = (await NairaOperation.findOneAndUpdate({ _id: op._id }, { $set: { "trade.sendId": oid(sendId), "trade.providerOrderId": order.orderId } }, { new: true })) ?? op;
    } catch {
      await NairaOperation.updateOne({ _id: op._id }, { $set: { status: "cancelled", failureReason: "quote_expired" } });
      await BeryvaSend.updateOne({ _id: oid(sendId), status: "draft" }, { $set: { status: "cancelled" } });
      return failNaira("quote_expired");
    }
    await auditNaira({ userId: me, action: "naira_sell", context: actor.context, opId: op._id, amount: op.amount, detail: `sell ${quoteView(quote).cryptoFormatted} ${quote.asset} at ${quote.rate} kobo` });
  }
  return { ok: true, op: await toNairaView(me, op), quote: quoteView(quote), sendId };
}

// ---------------------------------------------------------------------------
// Buy: after the Beryva lock check (called by confirmNairaOp, the operation already claimed)

export async function executeBuy(actor: KeyActor, op: INairaOperation): Promise<{ ok: true; op: NairaOpView } | NairaFailure> {
  const me = oid(actor.userId);
  const t = op.trade!;
  const fail = async (reason: string, message?: string) => {
    await NairaOperation.updateOne({ _id: op._id, status: "confirming" }, { $set: { status: "failed", failureReason: reason } });
    await auditNaira({ userId: me, action: "naira_refused", context: actor.context, opId: op._id, amount: op.amount, detail: `buy: ${reason}` });
    return failNaira(reason === "quote_expired" ? "quote_expired" : reason === "treasury_low" ? "treasury_low" : "busy", message);
  };
  if (t.quoteExpiresAt.getTime() <= Date.now()) return fail("quote_expired");
  const status = await kycStatus(actor.userId);
  const quote: DeskQuote = { quoteId: t.quoteId, side: "buy", asset: t.asset, rate: t.rate, naira: op.amount, fee: op.fee, crypto: BigInt(t.cryptoAmount), expiresAt: t.quoteExpiresAt };
  const short = await treasuryCovers(quote);
  if (short) return fail("treasury_low", short.message);
  let orderId: string;
  try {
    orderId = (await cryptoDesk().placeOrder(quote)).orderId;
  } catch {
    return fail("quote_expired");
  }

  const posted = await postJournal({
    idempotencyKey: `op:${op._id}`,
    kind: "buy",
    lines: [
      { debit: LEDGER.user(me), credit: LEDGER.tradesInFlight, amount: op.amount },
      { debit: LEDGER.user(me), credit: LEDGER.fees, amount: op.fee },
    ],
    opId: op._id,
    check: async () => {
      const r = (await tradeRefusal({ userId: me, tier: status.tier, naira: op.amount, excludeId: op._id })) ?? (await outflowRefusal({ userId: me, tier: status.tier, amount: op.amount, sessionId: actor.sessionId, excludeId: op._id, trade: true }));
      return r ? { code: r.code, message: r.message } : null;
    },
  });
  if (!posted.ok) {
    if (posted.reason === "refused") return fail(posted.code, posted.message);
    if (posted.reason === "insufficient") return fail("insufficient", "That's more than your naira balance now. Nothing moved.");
    return fail("busy");
  }
  let processing =
    (await NairaOperation.findOneAndUpdate({ _id: op._id, status: "confirming" }, { $set: { status: "processing", "trade.providerOrderId": orderId, submittedAt: new Date(), sessionId: oid(actor.sessionId) } }, { new: true })) ?? op;
  await auditNaira({ userId: me, action: "naira_buy", context: actor.context, opId: op._id, amount: op.amount, detail: `buy ${quoteView(quote).cryptoFormatted} ${t.asset} at ${t.rate} kobo` });
  processing = await deliver(processing);
  return { ok: true, op: await toNairaView(me, processing) };
}

/** The treasury sends the coins. Can be called again safely (the delivery is keyed by the operation). */
async function deliver(op: INairaOperation): Promise<INairaOperation> {
  const t = op.trade!;
  try {
    const send = await deliverFromTreasury({ opId: op._id, buyerId: op.userId, asset: t.asset, to: t.toAddress, amount: BigInt(t.cryptoAmount) });
    const linked = (await NairaOperation.findOneAndUpdate({ _id: op._id }, { $set: { "trade.sendId": send._id } }, { new: true })) ?? op;
    if (send.status === "failed") await onTradeSendOutcome(send);
    return (await NairaOperation.findById(op._id)) ?? linked;
  } catch (err) {
    if (err instanceof TreasuryError) return refundBuy(op, err.reason === "low" ? "treasury_low" : "delivery_failed");
    throw err;
  }
}

async function refundBuy(op: INairaOperation, reason: string): Promise<INairaOperation> {
  if (op.status !== "processing") return op;
  await postJournal({
    idempotencyKey: `op:${op._id}:refund`,
    kind: "buy_refund",
    lines: [
      { debit: LEDGER.tradesInFlight, credit: LEDGER.user(op.userId), amount: op.amount },
      { debit: LEDGER.fees, credit: LEDGER.user(op.userId), amount: op.fee },
    ],
    opId: op._id,
  });
  const failed = await NairaOperation.findOneAndUpdate({ _id: op._id, status: "processing" }, { $set: { status: "failed", failureReason: reason } }, { new: true });
  if (!failed) return (await NairaOperation.findById(op._id)) ?? op;
  await auditNaira({ userId: failed.userId, action: "naira_buy_failed", context: SYSTEM_CONTEXT, opId: failed._id, amount: failed.amount, detail: reason });
  await notifyNaira(failed, "naira_buy_failed");
  return failed;
}

// ---------------------------------------------------------------------------
// The on-chain leg's outcome (from the send tracker)

export async function onTradeSendOutcome(send: IBeryvaSend): Promise<void> {
  if (!send.naira) return;
  await connectToDatabase();
  const op = await NairaOperation.findById(send.naira.opId);
  if (!op?.trade) return;

  if (send.naira.role === "buy") {
    if (send.status === "confirmed" && op.status === "processing") {
      await postJournal({ idempotencyKey: `op:${op._id}:delivered`, kind: "buy_delivered", lines: [{ debit: LEDGER.tradesInFlight, credit: LEDGER.cryptoDesk(op.provider), amount: op.amount }], opId: op._id });
      const done = await NairaOperation.findOneAndUpdate({ _id: op._id, status: "processing" }, { $set: { status: "completed", completedAt: new Date() } }, { new: true });
      if (done) {
        await auditNaira({ userId: done.userId, action: "naira_buy_delivered", context: SYSTEM_CONTEXT, opId: done._id, amount: done.amount, detail: `${send.asset} ${send.hash ?? ""}`.slice(0, 120) });
        await notifyNaira(done, "naira_buy_done");
      }
    } else if (send.status === "failed") {
      await refundBuy(op, send.failureReason === "insufficient_funds" ? "treasury_low" : "delivery_failed");
    }
    return;
  }

  // Sell: the person's crypto reached the treasury.
  if (send.status === "confirmed" && (op.status === "draft" || op.status === "processing")) {
    await postJournal({
      idempotencyKey: `op:${op._id}:credited`,
      kind: "sell",
      lines: [
        { debit: LEDGER.cryptoDesk(op.provider), credit: LEDGER.user(op.userId), amount: op.amount },
        { debit: LEDGER.cryptoDesk(op.provider), credit: LEDGER.fees, amount: op.fee },
      ],
      opId: op._id,
    });
    const done = await NairaOperation.findOneAndUpdate({ _id: op._id, status: { $in: ["draft", "processing"] } }, { $set: { status: "completed", completedAt: new Date() } }, { new: true });
    if (done) {
      await auditNaira({ userId: done.userId, action: "naira_sell_credited", context: SYSTEM_CONTEXT, opId: done._id, amount: done.amount, detail: `${send.asset} ${send.hash ?? ""}`.slice(0, 120) });
      await notifyNaira(done, "naira_sell_done");
    }
  } else if (send.status === "failed" && (op.status === "draft" || op.status === "processing")) {
    const failed = await NairaOperation.findOneAndUpdate({ _id: op._id, status: { $in: ["draft", "processing"] } }, { $set: { status: "failed", failureReason: "send_failed" } }, { new: true });
    if (failed) {
      await auditNaira({ userId: failed.userId, action: "naira_sell_failed", context: SYSTEM_CONTEXT, opId: failed._id, amount: failed.amount, detail: send.failureReason ?? "send failed" });
      await notifyNaira(failed, "naira_sell_failed");
    }
  }
}

/** A trade that's moving: follows its on-chain leg (lazy, like sends). */
export async function refreshTradeOp(op: INairaOperation): Promise<INairaOperation> {
  const t = op.trade;
  if (!t || !["draft", "processing"].includes(op.status)) return op;
  // A buy whose delivery never got made (the server stopped in between): make it now.
  if (op.kind === "buy" && op.status === "processing" && !t.sendId) {
    if (Date.now() - (op.submittedAt ?? op.updatedAt).getTime() > 60_000) return deliver(op);
    return op;
  }
  if (!t.sendId) return op;
  let send: IBeryvaSend | null = await BeryvaSend.findById(t.sendId);
  if (!send) return op;
  if (op.kind === "sell") {
    if (send.status === "cancelled" || (send.status === "draft" && send.expiresAt.getTime() <= Date.now())) {
      const gone = await NairaOperation.findOneAndUpdate({ _id: op._id, status: "draft" }, { $set: { status: "cancelled", failureReason: "send_cancelled" } }, { new: true });
      return gone ?? op;
    }
    if (op.status === "draft" && (send.status === "broadcasting" || send.status === "pending" || send.status === "confirmed")) {
      await NairaOperation.updateOne({ _id: op._id, status: "draft" }, { $set: { status: "processing", submittedAt: send.broadcastAt ?? new Date() } });
    }
  }
  send = await refreshSend(send);
  // The tracker settles on a status change; this catches one it missed.
  if (send.status === "confirmed" || send.status === "failed") await onTradeSendOutcome(send);
  return (await NairaOperation.findById(op._id)) ?? op;
}
