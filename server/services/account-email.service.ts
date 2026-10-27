import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { WalletAuditLog } from "@/models/beryva/WalletAuditLog";
import { rateLimiter } from "@/server/lib/rate-limit";
import { requestOtp, verifyOtp } from "@/server/services/otp.service";
import type { BeryvaRequestContext } from "@/server/beryva/request-context";

/**
 * Phase W-1: adding an email to an account made with a wallet, for
 * recovery and notifications. The address is proved with a code sent to
 * it (the "verify_email" code, the same 6-digit codes as sign-in). An
 * account that already has an email keeps it: changing email isn't part of W-1.
 */
export type EmailFailure = { ok: false; reason: "rate_limited" | "has_email" | "taken" | "invalid" | "code"; message: string; resetAt?: Date };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export async function sendAddEmailCode(userId: string, rawEmail: string): Promise<{ ok: true } | EmailFailure> {
  const email = rawEmail.trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 200) return { ok: false, reason: "invalid", message: "That isn't an email address." };
  const r = await rateLimiter.consume(`add-email:${userId}`, 5, 60 * 60);
  if (!r.allowed) return { ok: false, reason: "rate_limited", message: "Too many codes. Wait an hour and try again.", resetAt: r.resetAt };
  await connectToDatabase();
  const user = await User.findById(userId).select("email").lean();
  if (user?.email) return { ok: false, reason: "has_email", message: "Your account already has an email." };
  // Same answer whether or not it's taken, so this can't be used to find out who's on Beryl.
  if (!(await User.exists({ email }))) await requestOtp(email, "verify_email");
  return { ok: true };
}

export async function confirmAddEmail(userId: string, rawEmail: string, code: string, context: BeryvaRequestContext): Promise<{ ok: true; email: string } | EmailFailure> {
  const email = rawEmail.trim().toLowerCase();
  const r = await rateLimiter.consume(`add-email-verify:${userId}`, 10, 10 * 60);
  if (!r.allowed) return { ok: false, reason: "rate_limited", message: "Too many tries. Wait a few minutes and try again.", resetAt: r.resetAt };
  if (!/^\d{6}$/.test(code)) return { ok: false, reason: "code", message: "Enter the 6-digit code from the email." };
  const result = await verifyOtp(email, code, "verify_email");
  if (!result.ok) return { ok: false, reason: "code", message: "That code isn't right or has expired. Ask for a new one." };
  await connectToDatabase();
  const uid = new Types.ObjectId(userId);
  try {
    const res = await User.updateOne({ _id: uid, $or: [{ email: { $exists: false } }, { email: null }] }, { $set: { email } });
    if (res.modifiedCount !== 1) return { ok: false, reason: "has_email", message: "Your account already has an email." };
  } catch (err) {
    if ((err as { code?: number }).code === 11000) return { ok: false, reason: "taken", message: "That email is already used by another Beryl account." };
    throw err;
  }
  await WalletAuditLog.create({ userId: uid, action: "account_email_added", sessionId: context.sessionId && Types.ObjectId.isValid(context.sessionId) ? new Types.ObjectId(context.sessionId) : undefined, device: context.device, ip: context.ip, at: new Date() });
  return { ok: true, email };
}
