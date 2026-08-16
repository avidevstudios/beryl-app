import { NextRequest } from "next/server";
import { emailSchema } from "@/validators/auth";
import { requestOtp } from "@/server/services/otp.service";
import { rateLimiter } from "@/server/lib/rate-limit";
import { Errors, jsonOk } from "@/server/lib/api-response";

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const parsed = emailSchema.safeParse(body);
  if (!parsed.success) return Errors.badRequest(parsed.error.errors[0]?.message ?? "Invalid email.");

  // Rate limit by email (not by session — the person isn't signed in yet).
  // Generous enough for real retries, tight enough to block spamming an inbox.
  const limit = await rateLimiter.consume(`otp-request:${parsed.data.email}`, 5, 10 * 60);
  if (!limit.allowed) return Errors.rateLimited(limit.resetAt);

  await requestOtp(parsed.data.email, "sign_in");

  return jsonOk({ sent: true });
}
