import { NextRequest } from "next/server";
import { DEMO_TEXT } from "@/server/demo/config";
import { demoRefusal } from "@/server/demo/guard";
import { Errors, jsonError, jsonOk } from "@/server/lib/api-response";
import { getCurrentSession } from "@/server/lib/session";
import { confirmAddEmail } from "@/server/services/account-email.service";
import { requestContext } from "@/server/beryva/request-context";

/** Phase W-1: the code from the email: the address becomes the account's email. */
export async function POST(req: NextRequest) {
  const session = await getCurrentSession();
  if (!session) return Errors.unauthorized();
  // Phase DEMO: demo accounts can't change how they sign in.
  const demo = await demoRefusal(session.userId, DEMO_TEXT.signIn);
  if (demo) return demo;
  const body = (await req.json().catch(() => null)) as { email?: unknown; code?: unknown } | null;
  if (typeof body?.email !== "string" || typeof body?.code !== "string") return Errors.badRequest("Enter the email and its code.");
  const result = await confirmAddEmail(session.userId, body.email, body.code.trim(), await requestContext(session.sessionId, req.headers));
  if (!result.ok) {
    if (result.reason === "rate_limited") return Errors.rateLimited(result.resetAt ?? new Date());
    return jsonError(result.reason === "taken" || result.reason === "has_email" ? 409 : 400, result.message, result.reason);
  }
  return jsonOk({ email: result.email });
}
