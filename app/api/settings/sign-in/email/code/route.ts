import { NextRequest } from "next/server";
import { Errors, jsonError, jsonOk } from "@/server/lib/api-response";
import { getCurrentSession } from "@/server/lib/session";
import { sendAddEmailCode } from "@/server/services/account-email.service";

/** Phase W-1: a code to the email a wallet-only account wants to add. */
export async function POST(req: NextRequest) {
  const session = await getCurrentSession();
  if (!session) return Errors.unauthorized();
  const body = (await req.json().catch(() => null)) as { email?: unknown } | null;
  if (typeof body?.email !== "string") return Errors.badRequest("Enter an email address.");
  const result = await sendAddEmailCode(session.userId, body.email);
  if (!result.ok) return result.reason === "rate_limited" ? Errors.rateLimited(result.resetAt ?? new Date()) : jsonError(result.reason === "has_email" ? 409 : 400, result.message, result.reason);
  return jsonOk({ sent: true });
}
