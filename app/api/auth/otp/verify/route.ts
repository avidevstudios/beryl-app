import { NextRequest } from "next/server";
import { otpVerifySchema } from "@/validators/auth";
import { verifyOtp } from "@/server/services/otp.service";
import { findUserByEmail, issueSession } from "@/server/services/auth.service";
import { setSessionCookie, createPendingSignupToken, setPendingSignupCookie } from "@/server/lib/session";
import { rateLimiter } from "@/server/lib/rate-limit";
import { Errors, jsonError, jsonOk } from "@/server/lib/api-response";
import { signInRefusal } from "@/server/services/account-restriction.service";

const REASON_MESSAGES: Record<string, string> = {
  not_found: "No code was requested for this email, or it was already used.",
  expired: "That code has expired. Request a new one.",
  too_many_attempts: "Too many incorrect attempts. Request a new code.",
  incorrect: "That code isn't right. Double-check and try again.",
};

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const parsed = otpVerifySchema.safeParse(body);
  if (!parsed.success) return Errors.badRequest(parsed.error.errors[0]?.message ?? "Invalid request.");

  const limit = await rateLimiter.consume(`otp-verify:${parsed.data.email}`, 10, 10 * 60);
  if (!limit.allowed) return Errors.rateLimited(limit.resetAt);

  const result = await verifyOtp(parsed.data.email, parsed.data.code, "sign_in");
  if (!result.ok) return Errors.badRequest(REASON_MESSAGES[result.reason] ?? "Verification failed.");

  const existingUser = await findUserByEmail(parsed.data.email);

  if (existingUser) {
    // Phase A-1: suspended and banned accounts can't sign in.
    const refused = signInRefusal(existingUser);
    if (refused) return jsonError(403, refused, "account_restricted");
    const token = await issueSession(existingUser._id, {
      userAgent: req.headers.get("user-agent") ?? undefined,
      ip: req.headers.get("x-forwarded-for") ?? undefined,
    });
    await setSessionCookie(token);
    return jsonOk({ newUser: false });
  }

  // No account yet — hand back a short-lived pending-signup token instead
  // of a session, so onboarding (username + profile) can proceed without
  // re-sending a code, but no account exists until it's completed.
  const pendingToken = await createPendingSignupToken(parsed.data.email);
  await setPendingSignupCookie(pendingToken);
  return jsonOk({ newUser: true });
}
