import { NextRequest } from "next/server";
import { emailSchema } from "@/validators/auth";
import { requestOtp } from "@/server/services/otp.service";
import { rateLimiter } from "@/server/lib/rate-limit";
import { Errors, jsonError, jsonOk } from "@/server/lib/api-response";
import * as Sentry from "@sentry/nextjs";

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const parsed = emailSchema.safeParse(body);
  if (!parsed.success) return Errors.badRequest(parsed.error.errors[0]?.message ?? "Invalid email.");

  // Rate limit by email (not by session — the person isn't signed in yet).
  // Generous enough for real retries, tight enough to block spamming an inbox.
  const limit = await rateLimiter.consume(`otp-request:${parsed.data.email}`, 5, 10 * 60);
  if (!limit.allowed) return Errors.rateLimited(limit.resetAt);

  try {
    await requestOtp(parsed.data.email, "sign_in");
  } catch (err) {
    // Phase S-1: until the app has its own email domain, Resend only delivers to the owner's address (docs/DEPLOY.md).
    console.error("[otp] sending the code failed", err instanceof Error ? err.message : err);
    Sentry.captureException(err);
    return jsonError(503, "We couldn't email a code to that address right now. Sign in with a wallet instead, or try again later.", "email_unavailable");
  }

  return jsonOk({ sent: true });
}
