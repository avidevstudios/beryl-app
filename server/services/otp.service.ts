import { randomInt } from "node:crypto";
import bcrypt from "bcryptjs";
import { connectToDatabase } from "@/lib/mongodb";
import { OtpCode } from "@/models/OtpCode";
import { emailProvider, type EmailMessage } from "@/server/services/email/email-provider";
import { BRAND } from "@/lib/brand";

const CODE_LENGTH = 6;
const CODE_TTL_MINUTES = 10;
const MAX_VERIFY_ATTEMPTS = 5;

/** A uniform 6-digit code from the OS CSPRNG (never Math.random, which is predictable). */
export function generateCode(): string {
  return randomInt(0, 10 ** CODE_LENGTH).toString().padStart(CODE_LENGTH, "0");
}

export async function requestOtp(email: string, purpose: "sign_in" | "verify_email"): Promise<void> {
  await connectToDatabase();
  const code = generateCode();
  const codeHash = await bcrypt.hash(code, 10);
  const expiresAt = new Date(Date.now() + CODE_TTL_MINUTES * 60 * 1000);

  await OtpCode.create({ email: email.toLowerCase(), codeHash, purpose, expiresAt });

  await emailProvider.send(otpEmail(email, code));
}

/** The sign-in code email, in the name of the app that sent it (Phase S-1: Beryl or BitKorra). */
export function otpEmail(to: string, code: string, appName: string = BRAND.name): EmailMessage {
  return {
    to,
    subject: `Your ${appName} verification code`,
    text: `Your ${appName} verification code is ${code}. It expires in ${CODE_TTL_MINUTES} minutes. If you didn't request this, you can ignore this email.`,
    html: `<p>Your ${appName} verification code is:</p><p style="font-size:28px;font-weight:700;letter-spacing:4px;">${code}</p><p>It expires in ${CODE_TTL_MINUTES} minutes. If you didn't request this, you can ignore this email.</p>`,
  };
}

export type OtpVerifyResult =
  | { ok: true }
  | { ok: false; reason: "not_found" | "expired" | "too_many_attempts" | "incorrect" };

export async function verifyOtp(
  email: string,
  code: string,
  purpose: "sign_in" | "verify_email"
): Promise<OtpVerifyResult> {
  await connectToDatabase();

  const record = await OtpCode.findOne({
    email: email.toLowerCase(),
    purpose,
    consumedAt: { $exists: false },
  }).sort({ createdAt: -1 });

  if (!record) return { ok: false, reason: "not_found" };
  if (record.expiresAt.getTime() < Date.now()) return { ok: false, reason: "expired" };
  if (record.attempts >= MAX_VERIFY_ATTEMPTS) return { ok: false, reason: "too_many_attempts" };

  const matches = await bcrypt.compare(code, record.codeHash);
  if (!matches) {
    record.attempts += 1;
    await record.save();
    return { ok: false, reason: "incorrect" };
  }

  record.consumedAt = new Date();
  await record.save();
  return { ok: true };
}
