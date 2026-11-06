import { NextRequest } from "next/server";
import { DEMO_TEXT } from "@/server/demo/config";
import { demoRefusal } from "@/server/demo/guard";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { getCurrentSession } from "@/server/lib/session";
import { walletMessage } from "@/server/services/wallet-auth.service";
import { chainOf, ipOf, walletAuthFailure } from "@/server/lib/wallet-auth-route";

/** Phase W-1: the message a wallet signs to become one of your sign-in wallets. */
export async function POST(req: NextRequest) {
  const session = await getCurrentSession();
  if (!session) return Errors.unauthorized();
  // Phase DEMO: demo accounts can't change how they sign in.
  const demo = await demoRefusal(session.userId, DEMO_TEXT.signIn);
  if (demo) return demo;
  const body = (await req.json().catch(() => null)) as { chain?: unknown; address?: unknown } | null;
  const chain = chainOf(body?.chain);
  if (!chain || typeof body?.address !== "string") return Errors.badRequest("Pick a wallet first.");
  const result = await walletMessage({ chain, address: body.address, purpose: "link", userId: session.userId }, ipOf(req));
  if (!result.ok) return walletAuthFailure(result);
  return jsonOk({ message: result.message, expiresAt: result.expiresAt });
}
