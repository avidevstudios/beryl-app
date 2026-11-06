import { NextRequest } from "next/server";
import { demoRefusal } from "@/server/demo/guard";
import { getCurrentUserId } from "@/server/lib/session";
import { requestPhoneVerification } from "@/server/services/phone-verification.service";
import { phoneVerificationRequestSchema } from "@/validators/profile";
import { Errors, jsonError, jsonOk } from "@/server/lib/api-response";
import { maskPhoneNumber } from "@/lib/phone";

const REASON_MESSAGES: Record<string, string> = {
  invalid_phone: "Enter your number in international format, starting with + and your country code.",
  already_verified: "This number is already verified on your account.",
  phone_taken: "This phone number is already used by another account.",
};

/**
 * Phase 8 — sends a 6-digit code to the given number (dev: printed to the
 * server console by the SMS provider). Rate-limited per user and per
 * number inside phone-verification.service.ts.
 */
export async function POST(req: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  // Phase DEMO: no texts to real phone numbers from demo accounts.
  const demo = await demoRefusal(userId);
  if (demo) return demo;

  const body = await req.json().catch(() => null);
  const parsed = phoneVerificationRequestSchema.safeParse(body);
  if (!parsed.success) return Errors.badRequest(parsed.error.errors[0]?.message ?? "Invalid phone number.");

  const result = await requestPhoneVerification(userId, parsed.data.phoneNumber);
  if (!result.ok) {
    if (result.reason === "rate_limited") return Errors.rateLimited(result.resetAt);
    return jsonError(400, REASON_MESSAGES[result.reason] ?? "Couldn't send a code.", result.reason);
  }

  return jsonOk({ sent: true, phoneNumber: result.phoneNumber, maskedPhoneNumber: maskPhoneNumber(result.phoneNumber) });
}
