import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { issueSession } from "@/server/services/auth.service";
import { verifyWalletSignIn } from "@/server/services/wallet-auth.service";
import { createPendingWalletToken, setPendingWalletCookie, setSessionCookie } from "@/server/lib/session";
import { requestContext } from "@/server/beryva/request-context";
import { chainOf, walletAuthFailure } from "@/server/lib/wallet-auth-route";

/**
 * Phase W-1: a signed sign-in message. A wallet that signs in to an
 * account gets a session, exactly like an email code; a new wallet goes on
 * to the profile step (a 15-minute pending token, not a session).
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { chain?: unknown; message?: unknown; signature?: unknown } | null;
  const chain = chainOf(body?.chain);
  if (!chain || typeof body?.message !== "string" || typeof body?.signature !== "string") return Errors.badRequest("That sign-in isn't valid. Start again.");
  const result = await verifyWalletSignIn({ chain, message: body.message, signature: body.signature }, await requestContext(undefined, req.headers));
  if (!result.ok) return walletAuthFailure(result);
  if (result.existing) {
    const token = await issueSession(result.userId, { userAgent: req.headers.get("user-agent") ?? undefined, ip: req.headers.get("x-forwarded-for") ?? undefined });
    await setSessionCookie(token);
    return jsonOk({ newUser: false });
  }
  await setPendingWalletCookie(await createPendingWalletToken(result.wallet));
  return jsonOk({ newUser: true });
}
