import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { walletMessage } from "@/server/services/wallet-auth.service";
import { chainOf, ipOf, walletAuthFailure } from "@/server/lib/wallet-auth-route";

/** Phase W-1: the Sign-In with Ethereum or Solana message for this wallet to sign (no account needed). */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { chain?: unknown; address?: unknown } | null;
  const chain = chainOf(body?.chain);
  if (!chain || typeof body?.address !== "string") return Errors.badRequest("Pick a wallet first.");
  const result = await walletMessage({ chain, address: body.address, purpose: "signin" }, ipOf(req));
  if (!result.ok) return walletAuthFailure(result);
  return jsonOk({ message: result.message, expiresAt: result.expiresAt });
}
