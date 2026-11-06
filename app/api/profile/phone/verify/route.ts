import { NextRequest } from "next/server";
import { demoRefusal } from "@/server/demo/guard";
import { getCurrentUserId } from "@/server/lib/session";
import { verifyPhoneCode } from "@/server/services/phone-verification.service";
import { phoneVerificationConfirmSchema } from "@/validators/profile";
import { Errors, jsonError, jsonOk } from "@/server/lib/api-response";

const REASON_MESSAGES: Record<string, string> = {
  invalid_phone: "Enter your number in international format, starting with + and your country code.",
  not_found: "No code was requested for this number, or it was already used.",
  expired: "That code has expired. Request a new one.",
  too_many_attempts: "Too many incorrect attempts. Request a new code.",
  incorrect: "That code isn't right. Double-check and try again.",
  phone_taken: "This phone number is already used by another account.",
};

/** Phase 8 — confirms the code and, only then, saves the verified number on the account. */
export async function POST(req: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  // Phase DEMO: no texts to real phone numbers from demo accounts.
  const demo = await demoRefusal(userId);
  if (demo) return demo;

  const body = await req.json().catch(() => null);
  const parsed = phoneVerificationConfirmSchema.safeParse(body);
  if (!parsed.success) return Errors.badRequest(parsed.error.errors[0]?.message ?? "Invalid request.");

  const result = await verifyPhoneCode(userId, parsed.data.phoneNumber, parsed.data.code);
  if (!result.ok) {
    if (result.reason === "rate_limited") return Errors.rateLimited(result.resetAt);
    return jsonError(400, REASON_MESSAGES[result.reason] ?? "Verification failed.", result.reason);
  }

  return jsonOk({ verified: true, phoneNumber: result.phoneNumber });
}
