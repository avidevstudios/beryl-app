import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { rateLimiter } from "@/server/lib/rate-limit";
import { WalletAuditLog, type WalletAuditAction } from "@/models/beryva/WalletAuditLog";
import { hasOpenedBeryva } from "@/server/beryva/account.service";
import { checkGrant, getWallet, type KeyActor } from "@/server/beryva/lock/lock.service";
import type { BeryvaRequestContext } from "@/server/beryva/request-context";
import { NAIRA_RATE_LIMITS } from "@/lib/beryva/naira/config";

/**
 * Phase I-7: what every naira service shares: the failure type and its
 * messages, per-user rate limits, the "Wallet area" check (an in-app
 * Beryva wallet, unlocked: the Beryva lock confirms every naira movement)
 * and the audit log.
 */
export type NairaReason =
  | "rate_limited"
  | "not_opened"
  | "no_wallet"
  | "locked"
  | "tier_required"
  | "no_account"
  | "bad_input"
  | "insufficient"
  | "limit_per_transfer"
  | "limit_daily"
  | "limit_balance"
  | "velocity"
  | "new_device"
  | "recipient_not_found"
  | "recipient_not_ready"
  | "self"
  | "not_own_name"
  | "account_not_found"
  | "provider_unavailable"
  | "provider_rejected"
  | "payouts_not_ready"
  | "not_found"
  | "expired"
  | "not_draft"
  | "approval_required"
  | "quote_expired"
  | "quotes_unavailable"
  | "too_small"
  | "trade_limit"
  | "trade_daily"
  | "treasury_unavailable"
  | "treasury_low"
  | "kyc_failed"
  | "kyc_order"
  | "kyc_done"
  | "busy"
  // Phase A-1: a kill switch is on, or this person's money is frozen.
  | "paused"
  | "frozen";

export type NairaFailure = { ok: false; reason: NairaReason; message: string; resetAt?: Date };

const MESSAGES: Partial<Record<NairaReason, string>> = {
  not_opened: "Open your BitKorra wallet first.",
  no_wallet: "Create your BitKorra wallet first. Naira uses its lock to confirm every movement.",
  locked: "BitKorra is locked. Unlock it to continue.",
  no_account: "Get your naira account number first.",
  bad_input: "That isn't valid. Check it and try again.",
  insufficient: "That's more than your naira balance.",
  self: "That's you. Pick someone else.",
  recipient_not_found: "No one with that username can receive naira. Check the spelling.",
  recipient_not_ready: "They can't receive naira yet: they need a BitKorra wallet and a verified phone number.",
  account_not_found: "That bank account doesn't exist. Check the bank and the account number.",
  provider_unavailable: "Couldn't reach the bank partner. Nothing moved. Try again in a minute.",
  payouts_not_ready: "Bank payouts aren't set up on this server yet.",
  not_found: "That doesn't exist.",
  expired: "This review expired. Start again.",
  not_draft: "This was already confirmed or cancelled.",
  approval_required: "Confirm with your BitKorra lock first.",
  quote_expired: "This quote expired. Get a new one.",
  quotes_unavailable: "Quotes aren't available right now because prices can't be read. Try again in a few minutes.",
  treasury_unavailable: "Buying and selling crypto isn't set up on this server yet.",
  busy: "Lots happening on your account right now. Try again.",
};

export function failNaira(reason: NairaReason, message?: string, extra: Partial<NairaFailure> = {}): NairaFailure {
  return { ok: false, reason, message: message ?? MESSAGES[reason] ?? "That didn't work. Try again.", ...extra };
}

export async function nairaLimited(key: keyof typeof NAIRA_RATE_LIMITS, subject: string): Promise<NairaFailure | null> {
  const { limit, windowSeconds } = NAIRA_RATE_LIMITS[key];
  const result = await rateLimiter.consume(`beryva-naira-${key}:${subject}`, limit, windowSeconds);
  return result.allowed ? null : failNaira("rate_limited", "Too many tries. Wait a moment and try again.", { resetAt: result.resetAt });
}

export function oid(id: string | Types.ObjectId): Types.ObjectId {
  return typeof id === "string" ? new Types.ObjectId(id) : id;
}

/** The naira area needs an opened Beryva, an in-app wallet (its lock confirms every movement) and an unlocked session. */
export async function nairaAccess(actor: KeyActor): Promise<NairaFailure | null> {
  if (!(await hasOpenedBeryva(actor.userId))) return failNaira("not_opened");
  if (!(await getWallet(actor.userId))) return failNaira("no_wallet");
  if (!(await checkGrant(actor.userId, actor.sessionId))) return failNaira("locked");
  return null;
}

export const SYSTEM_CONTEXT: BeryvaRequestContext = { device: "BitKorra server (naira)" };

export async function auditNaira(p: {
  userId: string | Types.ObjectId;
  action: WalletAuditAction;
  context: BeryvaRequestContext;
  opId?: Types.ObjectId | null;
  amount?: number;
  detail?: string;
}): Promise<void> {
  await connectToDatabase();
  await WalletAuditLog.create({
    userId: oid(p.userId),
    action: p.action,
    opId: p.opId ?? undefined,
    amount: p.amount !== undefined ? String(p.amount) : undefined,
    asset: p.amount !== undefined ? "NGN" : undefined,
    detail: p.detail?.slice(0, 120),
    sessionId: p.context.sessionId && Types.ObjectId.isValid(p.context.sessionId) ? new Types.ObjectId(p.context.sessionId) : undefined,
    device: p.context.device,
    ip: p.context.ip,
    at: new Date(),
  });
}
