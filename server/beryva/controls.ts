import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { KillSwitch, MoneyControl, type IMoneyControl } from "@/models/beryva/MoneyControls";
import { KILL_SWITCHES, KILL_SWITCH_DEFAULT_MESSAGES, type KillSwitchKey } from "@/lib/admin/config";
import { TIER_LIMITS, type KycTier, type TierLimits } from "@/lib/beryva/naira/config";

/**
 * Phase A-1: the money area's emergency controls, set in the admin console
 * and checked by the money services on every action that moves money:
 *
 * - Kill switches pause a feature for everyone, at once (read on every
 *   check, no cache). "money" pauses the whole money area: every Beryva
 *   route answers 503 with the message (server/beryva/http.ts). Incoming
 *   money still lands: webhooks, the trackers and reconciliation keep
 *   running, so nothing already moving is lost.
 * - A frozen person can't move money out (sends, swaps, naira transfers,
 *   payouts, buying and selling). They can still see and receive.
 * - Raised limits (four-eyes in the console) lift a person's naira limits
 *   above their tier's, until a date.
 */
export type MoneyFeature = Exclude<KillSwitchKey, "money">;

export type MoneyBlock = { code: "paused" | "frozen"; message: string };

export const FROZEN_MESSAGE = "Money can't leave your account right now while we check something. Your balance is safe. Contact support if you need help.";

export interface PauseView {
  key: KillSwitchKey;
  message: string;
  since: string;
}

/** Every switch that's on, for banners and the console. */
export async function activePauses(): Promise<PauseView[]> {
  await connectToDatabase();
  const rows = await KillSwitch.find({ paused: true }).lean();
  return rows
    .sort((a, b) => KILL_SWITCHES.indexOf(a.key) - KILL_SWITCHES.indexOf(b.key))
    .map((r) => ({ key: r.key, message: r.message || KILL_SWITCH_DEFAULT_MESSAGES[r.key], since: r.changedAt.toISOString() }));
}

/** The whole money area is paused: its message, or null. */
export async function moneyAreaPaused(): Promise<string | null> {
  await connectToDatabase();
  const row = await KillSwitch.findOne({ key: "money", paused: true }).select("message").lean();
  return row ? row.message || KILL_SWITCH_DEFAULT_MESSAGES.money : null;
}

export async function moneyControlOf(userId: string | Types.ObjectId): Promise<IMoneyControl | null> {
  await connectToDatabase();
  return MoneyControl.findOne({ userId: typeof userId === "string" ? new Types.ObjectId(userId) : userId });
}

/**
 * Can this person move money out through this feature right now? The
 * whole-area switch, then the feature's switch, then a freeze on them.
 */
export async function moneyBlock(userId: string | Types.ObjectId, feature: MoneyFeature): Promise<MoneyBlock | null> {
  await connectToDatabase();
  const [switches, control] = await Promise.all([KillSwitch.find({ key: { $in: ["money", feature] }, paused: true }).select("key message").lean(), moneyControlOf(userId)]);
  const area = switches.find((s) => s.key === "money");
  if (area) return { code: "paused", message: area.message || KILL_SWITCH_DEFAULT_MESSAGES.money };
  const own = switches.find((s) => s.key === feature);
  if (own) return { code: "paused", message: own.message || KILL_SWITCH_DEFAULT_MESSAGES[feature] };
  if (control?.frozenAt) return { code: "frozen", message: FROZEN_MESSAGE };
  return null;
}

/** A person's naira limits: their tier's, raised where an admin raised them (and not past the override's end). */
export function effectiveLimits(tier: KycTier, control: Pick<IMoneyControl, "limits"> | null | undefined, now = new Date()): TierLimits {
  const base = TIER_LIMITS[tier];
  const o = control?.limits;
  if (!o || tier < 1 || (o.until && o.until <= now)) return base;
  const up = (own: number, raised: number | null | undefined) => (raised && raised > own ? raised : own);
  return {
    maxBalance: base.maxBalance,
    perTransfer: up(base.perTransfer, o.perTransfer),
    dailyOut: up(base.dailyOut, o.dailyOut),
    trade: base.trade ? { perOrder: up(base.trade.perOrder, o.tradePerOrder), daily: up(base.trade.daily, o.tradeDaily) } : null,
  };
}

export async function limitsFor(userId: string | Types.ObjectId, tier: KycTier): Promise<TierLimits> {
  return effectiveLimits(tier, await moneyControlOf(userId));
}
