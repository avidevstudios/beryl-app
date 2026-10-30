import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { rateLimiter } from "@/server/lib/rate-limit";
import { WalletAuditLog, type WalletAuditAction } from "@/models/beryva/WalletAuditLog";
import type { BeryvaRequestContext } from "@/server/beryva/request-context";
import { ChainUnavailableError } from "@/server/beryva/chain-reader";
import { P2P_RATE_LIMITS } from "@/lib/beryva/p2p/config";

/** Phase I-8: shared pieces of the P2P services. */
export type P2pReason =
  | "rate_limited"
  | "bad_input"
  | "not_found"
  | "forbidden"
  | "blocked"
  | "unavailable_user"
  | "self"
  | "paused"
  | "frozen"
  | "tier"
  | "limit"
  | "too_many_open"
  | "not_opened"
  | "no_wallet"
  | "locked"
  | "not_your_wallet"
  | "bank_name"
  | "ad_unavailable"
  | "wrong_state"
  | "insufficient"
  | "needs_gas"
  | "bad_hash"
  | "unavailable";

export type P2pFailure = { ok: false; reason: P2pReason; message: string; resetAt?: Date };

export const fail = (reason: P2pReason, message: string, extra: Partial<P2pFailure> = {}): P2pFailure => ({ ok: false, reason, message, ...extra });
export const isFailure = (x: unknown): x is P2pFailure => typeof x === "object" && x !== null && (x as { ok?: unknown }).ok === false;
export const oid = (id: string | Types.ObjectId) => (typeof id === "string" ? new Types.ObjectId(id) : id);
export const UNAVAILABLE = "Couldn't reach the network. Try again in a minute.";

export async function p2pLimited(kind: keyof typeof P2P_RATE_LIMITS, subject: string): Promise<P2pFailure | null> {
  const { limit, windowSeconds } = P2P_RATE_LIMITS[kind];
  const r = await rateLimiter.consume(`p2p-${kind}:${subject}`, limit, windowSeconds);
  return r.allowed ? null : fail("rate_limited", "Too many tries. Wait a few minutes and try again.", { resetAt: r.resetAt });
}

export async function fromChain<T>(fn: () => Promise<T>): Promise<T | P2pFailure> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ChainUnavailableError) return fail("unavailable", UNAVAILABLE);
    throw err;
  }
}

/** Phase I-8: the wallet audit log entry of a P2P step. Never throws. */
export async function auditP2p(p: { userId: Types.ObjectId; action: WalletAuditAction; context?: BeryvaRequestContext | null; asset?: string; amount?: string; hash?: string | null; sendId?: Types.ObjectId | null; detail: string }): Promise<void> {
  try {
    await connectToDatabase();
    await WalletAuditLog.create({
      userId: p.userId,
      action: p.action,
      asset: p.asset,
      amount: p.amount,
      hash: p.hash ?? undefined,
      sendId: p.sendId ?? undefined,
      detail: p.detail.slice(0, 120),
      sessionId: p.context?.sessionId && Types.ObjectId.isValid(p.context.sessionId) ? new Types.ObjectId(p.context.sessionId) : undefined,
      device: p.context?.device,
      ip: p.context?.ip,
      at: new Date(),
    });
  } catch (err) {
    console.error("[p2p] audit log write failed", err);
  }
}

export const nairaText = (kobo: number) => `₦${(kobo / 100).toLocaleString("en-NG", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
