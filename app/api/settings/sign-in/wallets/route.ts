import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { getCurrentSession } from "@/server/lib/session";
import { linkSignInWallet } from "@/server/services/wallet-auth.service";
import { requestContext } from "@/server/beryva/request-context";
import { chainOf, walletAuthFailure } from "@/server/lib/wallet-auth-route";

/** Phase W-1: adds a sign-in wallet to this account (its signed link message). */
export async function POST(req: NextRequest) {
  const session = await getCurrentSession();
  if (!session) return Errors.unauthorized();
  const body = (await req.json().catch(() => null)) as { chain?: unknown; message?: unknown; signature?: unknown } | null;
  const chain = chainOf(body?.chain);
  if (!chain || typeof body?.message !== "string" || typeof body?.signature !== "string") return Errors.badRequest("That signature isn't valid. Start again.");
  const result = await linkSignInWallet(session.userId, { chain, message: body.message, signature: body.signature }, await requestContext(session.sessionId, req.headers));
  if (!result.ok) return walletAuthFailure(result);
  return jsonOk({ wallet: result.wallet });
}
