import { randomInt } from "crypto";
import bcrypt from "bcryptjs";
import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { normalizePhoneNumber } from "@/lib/phone";
import { User } from "@/models/User";
import { PhoneOtpCode } from "@/models/PhoneOtpCode";
import { rateLimiter } from "@/server/lib/rate-limit";
import { smsProvider } from "@/server/services/sms/sms-provider";

/**
 * Phase 8 — add/verify a phone number for an already signed-in user.
 * Mirrors otp.service.ts (6-digit bcrypt-hashed code, 10-minute expiry,
 * 5 wrong attempts max) but keyed by (userId, phoneNumber).
 *
 * The number is only written to User.phoneNumber AFTER a successful
 * verification, so phone search (which looks up User.phoneNumber) can only
 * ever find verified numbers. Uniqueness is checked when the code is
 * requested (fail fast) and again at verification time, backed by the
 * unique index on User.phoneNumber for races.
 *
 * Rate limits live here rather than in the route so they're covered by the
 * service tests; they use the shared rateLimiter like every other limit.
 */

const CODE_LENGTH = 6;
const CODE_TTL_MINUTES = 10;
const MAX_VERIFY_ATTEMPTS = 5;

export const PHONE_RATE_LIMITS = {
  requestPerUser: { limit: 5, windowSeconds: 10 * 60 },
  requestPerNumber: { limit: 5, windowSeconds: 60 * 60 },
  verifyPerUser: { limit: 10, windowSeconds: 10 * 60 },
} as const;

function toId(id: string | Types.ObjectId): Types.ObjectId {
  return typeof id === "string" ? new Types.ObjectId(id) : id;
}

function generateCode(): string {
  return randomInt(0, 10 ** CODE_LENGTH).toString().padStart(CODE_LENGTH, "0");
}

function isDuplicateKeyError(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: number }).code === 11000;
}

export type RequestPhoneVerificationResult =
  | { ok: true; phoneNumber: string; expiresInMinutes: number }
  | { ok: false; reason: "invalid_phone" | "already_verified" | "phone_taken" }
  | { ok: false; reason: "rate_limited"; resetAt: Date };

export async function requestPhoneVerification(
  userId: string | Types.ObjectId,
  rawPhoneNumber: string
): Promise<RequestPhoneVerificationResult> {
  const phoneNumber = normalizePhoneNumber(rawPhoneNumber);
  if (!phoneNumber) return { ok: false, reason: "invalid_phone" };

  await connectToDatabase();
  const uid = toId(userId);

  const { requestPerUser, requestPerNumber } = PHONE_RATE_LIMITS;
  const perUser = await rateLimiter.consume(`phone-verify-request:${uid}`, requestPerUser.limit, requestPerUser.windowSeconds);
  if (!perUser.allowed) return { ok: false, reason: "rate_limited", resetAt: perUser.resetAt };
  const perNumber = await rateLimiter.consume(
    `phone-verify-request-number:${phoneNumber}`,
    requestPerNumber.limit,
    requestPerNumber.windowSeconds
  );
  if (!perNumber.allowed) return { ok: false, reason: "rate_limited", resetAt: perNumber.resetAt };

  const self = await User.findById(uid).select("+phoneNumber phoneVerified").lean();
  if (self?.phoneNumber === phoneNumber && self.phoneVerified) return { ok: false, reason: "already_verified" };

  if (await User.exists({ phoneNumber, _id: { $ne: uid } })) return { ok: false, reason: "phone_taken" };

  const code = generateCode();
  await PhoneOtpCode.create({
    userId: uid,
    phoneNumber,
    codeHash: await bcrypt.hash(code, 10),
    expiresAt: new Date(Date.now() + CODE_TTL_MINUTES * 60 * 1000),
  });

  await smsProvider.send({
    to: phoneNumber,
    text: `Your Beryl verification code is ${code}. It expires in ${CODE_TTL_MINUTES} minutes.`,
  });

  return { ok: true, phoneNumber, expiresInMinutes: CODE_TTL_MINUTES };
}

export type VerifyPhoneCodeResult =
  | { ok: true; phoneNumber: string }
  | { ok: false; reason: "invalid_phone" | "not_found" | "expired" | "too_many_attempts" | "incorrect" | "phone_taken" }
  | { ok: false; reason: "rate_limited"; resetAt: Date };

export async function verifyPhoneCode(
  userId: string | Types.ObjectId,
  rawPhoneNumber: string,
  code: string
): Promise<VerifyPhoneCodeResult> {
  const phoneNumber = normalizePhoneNumber(rawPhoneNumber);
  if (!phoneNumber) return { ok: false, reason: "invalid_phone" };

  await connectToDatabase();
  const uid = toId(userId);

  const { verifyPerUser } = PHONE_RATE_LIMITS;
  const limit = await rateLimiter.consume(`phone-verify:${uid}`, verifyPerUser.limit, verifyPerUser.windowSeconds);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", resetAt: limit.resetAt };

  const record = await PhoneOtpCode.findOne({ userId: uid, phoneNumber, consumedAt: { $exists: false } }).sort({
    createdAt: -1,
  });
  if (!record) return { ok: false, reason: "not_found" };
  if (record.expiresAt.getTime() < Date.now()) return { ok: false, reason: "expired" };
  if (record.attempts >= MAX_VERIFY_ATTEMPTS) return { ok: false, reason: "too_many_attempts" };

  if (!(await bcrypt.compare(code, record.codeHash))) {
    record.attempts += 1;
    await record.save();
    return { ok: false, reason: "incorrect" };
  }

  record.consumedAt = new Date();
  await record.save();

  // Re-checked right before the write — another account may have verified
  // this number since the code was requested.
  if (await User.exists({ phoneNumber, _id: { $ne: uid } })) return { ok: false, reason: "phone_taken" };

  try {
    await User.updateOne({ _id: uid }, { $set: { phoneNumber, phoneVerified: true } });
  } catch (err) {
    if (isDuplicateKeyError(err)) return { ok: false, reason: "phone_taken" };
    throw err;
  }

  return { ok: true, phoneNumber };
}
