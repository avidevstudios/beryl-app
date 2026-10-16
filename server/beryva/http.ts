import type { NextRequest } from "next/server";
import { getCurrentSession } from "@/server/lib/session";
import { Errors, jsonError } from "@/server/lib/api-response";
import { isBeryvaEnabled } from "@/server/beryva/config";
import { requestContext, type BeryvaRequestContext } from "@/server/beryva/request-context";
import type { WalletFailure } from "@/server/beryva/wallet.service";
import { MAX_LINKED_WALLETS } from "@/lib/beryva/limits";

/**
 * Phase I-3: shared by every /api/beryva route. Beryva switched off
 * (BERYVA_ENABLED) answers 404, as if the routes didn't exist; then the
 * usual sign-in check.
 */
export async function beryvaRoute(
  req: NextRequest
): Promise<{ ok: true; userId: string; context: () => Promise<BeryvaRequestContext> } | { ok: false; response: Response }> {
  if (!isBeryvaEnabled()) return { ok: false, response: jsonError(404, "Beryva isn't available.", "beryva_disabled") };
  const session = await getCurrentSession();
  if (!session) return { ok: false, response: Errors.unauthorized() };
  return { ok: true, userId: session.userId, context: () => requestContext(session.sessionId, req.headers) };
}

/** Body JSON, or null when it isn't JSON. */
export async function readJson(req: NextRequest): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return null;
  }
}

const FAILURES: Record<Exclude<WalletFailure["reason"], "rate_limited">, { status: number; message: string }> = {
  not_opened: { status: 403, message: "Open your Beryva wallet first." },
  invalid_address: { status: 400, message: "That isn't a valid wallet address." },
  limit_reached: { status: 409, message: `You can link up to ${MAX_LINKED_WALLETS} wallets. Unlink one to add another.` },
  not_found: { status: 404, message: "That wallet isn't linked to your account." },
  invalid_nickname: { status: 400, message: "That nickname isn't allowed." },
  malformed: { status: 400, message: "That sign-in message isn't valid. Start again." },
  wrong_domain: { status: 400, message: "That sign-in message was made for a different site. Start again from Beryl." },
  wrong_uri: { status: 400, message: "That sign-in message was made for a different site. Start again from Beryl." },
  wrong_chain: { status: 400, message: "That sign-in message is for a different network. Beryva only uses Sepolia." },
  expired: { status: 400, message: "That sign-in message expired. Start again." },
  not_yet_valid: { status: 400, message: "That sign-in message isn't valid yet. Check your device's clock and start again." },
  nonce_unknown: { status: 400, message: "That sign-in message wasn't issued for you. Start again." },
  nonce_used: { status: 409, message: "That sign-in message was already used. Start again." },
  message_mismatch: { status: 400, message: "The signed message doesn't match the one Beryl sent. Start again." },
  bad_signature: { status: 400, message: "That signature doesn't match this wallet. Sign with the wallet you're linking." },
  linked_elsewhere: { status: 409, message: "This wallet is already linked to another Beryl account." },
  chain_unavailable: { status: 503, message: "Couldn't reach the Sepolia network. Try again in a minute." },
};

export function walletFailure(failure: WalletFailure): Response {
  if (failure.reason === "rate_limited") return Errors.rateLimited(failure.resetAt);
  const known = FAILURES[failure.reason];
  return jsonError(known.status, known.message, failure.reason);
}
