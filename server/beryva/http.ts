import { NextResponse, type NextRequest } from "next/server";
import { getCurrentSession } from "@/server/lib/session";
import { Errors, jsonError } from "@/server/lib/api-response";
import { isBeryvaEnabled } from "@/server/beryva/config";
import { requestContext, type BeryvaRequestContext } from "@/server/beryva/request-context";
import type { WalletFailure } from "@/server/beryva/wallet.service";
import { MAX_LINKED_WALLETS, PIN_LIMITS } from "@/lib/beryva/limits";
import { requireUnlockedIfWallet, type KeyActor, type LockFailure, type LockReason } from "@/server/beryva/lock/lock.service";

/**
 * Phase I-3: shared by every /api/beryva route. Beryva switched off
 * (BERYVA_ENABLED) answers 404, as if the routes didn't exist; then the
 * usual sign-in check.
 */
export async function beryvaRoute(
  req: NextRequest,
  opts: { lockGate?: boolean } = {}
): Promise<{ ok: true; userId: string; sessionId: string; context: () => Promise<BeryvaRequestContext> } | { ok: false; response: Response }> {
  if (!isBeryvaEnabled()) return { ok: false, response: jsonError(404, "Beryva isn't available.", "beryva_disabled") };
  const session = await getCurrentSession();
  if (!session) return { ok: false, response: Errors.unauthorized() };
  // Phase I-4: with an in-app wallet, the Wallet area's data needs the Beryva lock.
  if (opts.lockGate && !(await requireUnlockedIfWallet(session.userId, session.sessionId))) return { ok: false, response: lockFailure({ ok: false, reason: "locked" }) };
  return { ok: true, userId: session.userId, sessionId: session.sessionId, context: () => requestContext(session.sessionId, req.headers) };
}

/** Phase I-4: a route of the in-app wallet and its lock, with who is asking. */
export async function keyRoute(req: NextRequest): Promise<{ ok: true; actor: KeyActor } | { ok: false; response: Response }> {
  const route = await beryvaRoute(req);
  if (!route.ok) return route;
  return { ok: true, actor: { userId: route.userId, sessionId: route.sessionId, context: await route.context() } };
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

// Phase I-4: the in-app wallet and the Beryva lock.
const LOCK_FAILURES: Record<Exclude<LockReason, "rate_limited">, { status: number; message: string }> = {
  not_opened: { status: 403, message: "Open your Beryva wallet first." },
  no_wallet: { status: 404, message: "You don't have a Beryva wallet yet." },
  wallet_exists: { status: 409, message: "You already have a Beryva wallet." },
  locked: { status: 423, message: "Beryva is locked. Unlock it to continue." },
  challenge_invalid: { status: 409, message: "That request expired or was already used. Try again." },
  bad_device_signature: { status: 403, message: "This device couldn't be checked. Restore your wallet on it again." },
  device_unknown: { status: 404, message: "This device isn't set up for your Beryva wallet." },
  device_revoked: { status: 403, message: "This device was removed from your Beryva wallet. Unlock with a passkey or your recovery phrase to set it up again." },
  pin_not_set: { status: 409, message: "There's no PIN on this device yet." },
  pin_disabled: { status: 403, message: `The PIN on this device was turned off after ${PIN_LIMITS.wipeAfter} wrong tries. Unlock with a passkey or your recovery phrase, then set a new PIN.` },
  pin_locked: { status: 429, message: "Too many wrong PINs. Wait before trying again." },
  bad_input: { status: 400, message: "That request isn't valid." },
  bad_proof: { status: 403, message: "That didn't open your wallet. Try again." },
  phrase_mismatch: { status: 400, message: "That recovery phrase belongs to a different wallet. Check the words and try again." },
  no_slot: { status: 409, message: "This passkey can unlock Beryva but can't open your wallet on its own. Use your PIN instead." },
  no_passkey: { status: 404, message: "There's no passkey for your Beryva wallet yet." },
  passkey_failed: { status: 400, message: "That passkey couldn't be checked. Try again." },
  passkey_unknown: { status: 404, message: "That passkey isn't set up for your Beryva wallet." },
  passkey_limit: { status: 409, message: "You have the most passkeys allowed. Remove one to add another." },
  elevation_required: { status: 403, message: "Unlock again to add a passkey." },
  start_over_pending: { status: 409, message: "Starting over is already in progress." },
  no_start_over: { status: 404, message: "There's no start over to cancel." },
  code_invalid: { status: 400, message: "That code isn't right. Check the email and try again." },
  code_expired: { status: 400, message: "That code expired or was used too many times. Ask for a new one." },
  server_misconfigured: { status: 503, message: "Beryva isn't set up on this server yet." },
};

export function lockFailure(failure: LockFailure): Response {
  if (failure.reason === "rate_limited") return Errors.rateLimited(failure.resetAt ?? new Date());
  const known = LOCK_FAILURES[failure.reason];
  if (failure.reason === "pin_locked" && failure.lockedUntil) {
    return NextResponse.json(
      { error: { message: known.message, code: failure.reason, lockedUntil: failure.lockedUntil.toISOString(), attemptsLeft: failure.attemptsLeft } },
      { status: known.status }
    );
  }
  return jsonError(known.status, known.message, failure.reason);
}
