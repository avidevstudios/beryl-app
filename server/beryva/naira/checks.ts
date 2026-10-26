import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Session } from "@/models/Misc";
import { NairaOperation, type NairaOpKind } from "@/models/beryva/naira/NairaOperation";
import { NairaJournal } from "@/models/beryva/naira/NairaJournal";
import { LEDGER } from "@/server/beryva/naira/ledger";
import { formatNaira } from "@/lib/beryva/naira/money";
import { NEW_DEVICE_COOLING, VELOCITY, type KycTier } from "@/lib/beryva/naira/config";
import { limitsFor } from "@/server/beryva/controls";

/**
 * Phase I-7: the limits and fraud checks on money leaving a naira balance.
 * They run at the review (so people hear early) and again inside the
 * ledger's posting loop at confirm. What has gone out is read from the
 * ledger itself (a person's debits are serialized by the ledger's sequence
 * guard), so of two confirms racing each other, the second always sees
 * the first. Money a failed payout or buy gave back doesn't count.
 *
 * - Tier limits (raised for one person by an admin, Phase A-1): per transfer, per 24 hours (transfers, payouts and buys)
 *   and, for buying and selling, per order and per 24 hours.
 * - Velocity: at most VELOCITY.perHour / perDay outgoing operations.
 * - New-device cooling: a session signed in less than
 *   NEW_DEVICE_COOLING.hours ago can't move NEW_DEVICE_COOLING.largeAmount
 *   or more at once.
 */
export const OUT_KINDS: NairaOpKind[] = ["transfer", "payout", "buy"];
const COUNTED: string[] = ["confirming", "processing", "completed"];

export interface Refusal {
  code: "limit_per_transfer" | "limit_daily" | "velocity" | "new_device" | "trade_limit" | "trade_daily" | "tier_required";
  message: string;
}

/** What left this person's balance in the last `hours` (before fees, less what came back), and how many movements. */
async function ledgerOut(userId: Types.ObjectId, hours: number): Promise<{ amount: number; count: number }> {
  const account = LEDGER.user(userId);
  const since = new Date(Date.now() - hours * 60 * 60 * 1000);
  const outs = await NairaJournal.find({ "guard.account": account, kind: { $in: ["transfer", "payout", "buy"] }, at: { $gte: since } }).select("lines opId").lean();
  let amount = 0;
  for (const j of outs) for (const l of j.lines) if (l.debit === account && l.credit !== LEDGER.fees) amount += l.amount;
  const opIds = outs.map((j) => j.opId).filter((x): x is Types.ObjectId => Boolean(x));
  if (opIds.length > 0) {
    const back = await NairaJournal.find({ kind: { $in: ["payout_reversed", "buy_refund"] }, opId: { $in: opIds } }).select("lines").lean();
    for (const j of back) for (const l of j.lines) if (l.credit === account && l.debit !== LEDGER.fees) amount -= l.amount;
  }
  return { amount: Math.max(0, amount), count: outs.length };
}

/** Trades counted from operations (sells credit naira only once their crypto confirms). */
async function sumSince(userId: Types.ObjectId, kinds: NairaOpKind[], hours: number, excludeId?: Types.ObjectId): Promise<{ amount: number; count: number }> {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000);
  const [row] = await NairaOperation.aggregate<{ amount: number; count: number }>([
    { $match: { userId, kind: { $in: kinds }, status: { $in: COUNTED }, createdAt: { $gte: since }, ...(excludeId ? { _id: { $ne: excludeId } } : {}) } },
    { $group: { _id: null, amount: { $sum: "$amount" }, count: { $sum: 1 } } },
  ]);
  return { amount: row?.amount ?? 0, count: row?.count ?? 0 };
}

export async function outflowRefusal(p: { userId: Types.ObjectId; tier: KycTier; amount: number; sessionId?: string | null; excludeId?: Types.ObjectId; trade?: boolean }): Promise<Refusal | null> {
  await connectToDatabase();
  if (p.tier < 1) return { code: "tier_required", message: "Verify your phone number first to use naira." };
  const limits = await limitsFor(p.userId, p.tier);
  if (p.amount > limits.perTransfer && !p.trade) {
    return { code: "limit_per_transfer", message: `At Tier ${p.tier} you can send up to ${formatNaira(limits.perTransfer)} at a time.${p.tier < 3 ? " Verify more to raise it." : ""}` };
  }
  const day = await ledgerOut(p.userId, 24);
  if (day.amount + p.amount > limits.dailyOut) {
    const left = Math.max(0, limits.dailyOut - day.amount);
    return { code: "limit_daily", message: `That goes over your limit of ${formatNaira(limits.dailyOut)} in any 24 hours. You can still move ${formatNaira(left)} today.` };
  }
  const hour = await ledgerOut(p.userId, 1);
  if (hour.count >= VELOCITY.perHour || day.count >= VELOCITY.perDay) {
    return { code: "velocity", message: `For your safety, you can make up to ${VELOCITY.perHour} naira movements an hour and ${VELOCITY.perDay} a day. Try again later.` };
  }
  if (p.amount >= NEW_DEVICE_COOLING.largeAmount && p.sessionId && Types.ObjectId.isValid(p.sessionId)) {
    const session = await Session.findById(p.sessionId).select("createdAt").lean();
    if (session && Date.now() - session.createdAt.getTime() < NEW_DEVICE_COOLING.hours * 60 * 60 * 1000) {
      return {
        code: "new_device",
        message: `This device signed in less than ${NEW_DEVICE_COOLING.hours} hours ago, so it can't move ${formatNaira(NEW_DEVICE_COOLING.largeAmount)} or more at once yet. Send less, or use a device you've been signed in on longer.`,
      };
    }
  }
  return null;
}

/** Buying and selling: Tier 2 and up, per order and per 24 hours (buys and sells together). */
export async function tradeRefusal(p: { userId: Types.ObjectId; tier: KycTier; naira: number; excludeId?: Types.ObjectId }): Promise<Refusal | null> {
  const trade = (await limitsFor(p.userId, p.tier)).trade;
  if (!trade) return { code: "tier_required", message: "Buying and selling crypto needs Tier 2: verify your BVN or NIN and take a selfie." };
  if (p.naira > trade.perOrder) return { code: "trade_limit", message: `At Tier ${p.tier} you can buy or sell up to ${formatNaira(trade.perOrder)} at a time.` };
  const day = await sumSince(p.userId, ["buy", "sell"], 24, p.excludeId);
  if (day.amount + p.naira > trade.daily) {
    return { code: "trade_daily", message: `That goes over your buy and sell limit of ${formatNaira(trade.daily)} in any 24 hours. You can still trade ${formatNaira(Math.max(0, trade.daily - day.amount))} today.` };
  }
  return null;
}

/** What's been sent out today, for the limits shown up front. */
export async function usedToday(userId: Types.ObjectId): Promise<{ out: number; trade: number; count: number }> {
  await connectToDatabase();
  const [out, trade] = await Promise.all([ledgerOut(userId, 24), sumSince(userId, ["buy", "sell"], 24)]);
  return { out: out.amount, trade: trade.amount, count: out.count };
}
