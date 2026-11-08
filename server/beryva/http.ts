import { NextResponse, type NextRequest } from "next/server";
import { getCurrentSession } from "@/server/lib/session";
import { Errors, jsonError } from "@/server/lib/api-response";
import { isBeryvaEnabled } from "@/server/beryva/config";
import { demoRefusal, isDemoBlockedMoneyWrite, isDemoHiddenMoneyRoute } from "@/server/demo/guard";
import { moneyAreaPaused } from "@/server/beryva/controls";
import { requestContext, type BeryvaRequestContext } from "@/server/beryva/request-context";
import type { WalletFailure } from "@/server/beryva/wallet.service";
import type { SendFailure, SendReason } from "@/server/beryva/send/send.service";
import { MAX_LINKED_WALLETS, PIN_LIMITS } from "@/lib/beryva/limits";
import { requireUnlockedIfWallet, type KeyActor, type LockFailure, type LockReason } from "@/server/beryva/lock/lock.service";
import type { NairaFailure, NairaReason } from "@/server/beryva/naira/common";
import type { NameActionFailure, NameActionReason } from "@/server/beryva/names/actions.service";
import type { CreatorFailure } from "@/server/beryva/creator/common";
import type { P2pFailure, P2pReason } from "@/server/beryva/p2p/common";

/**
 * Phase I-3: shared by every /api/beryva route. Beryva switched off
 * (BERYVA_ENABLED) answers 404, as if the routes didn't exist; then the
 * usual sign-in check.
 */
export async function beryvaRoute(
  req: NextRequest,
  opts: { lockGate?: boolean } = {}
): Promise<{ ok: true; userId: string; sessionId: string; context: () => Promise<BeryvaRequestContext> } | { ok: false; response: Response }> {
  if (!isBeryvaEnabled()) return { ok: false, response: jsonError(404, "BitKorra isn't available.", "beryva_disabled") };
  const session = await getCurrentSession();
  if (!session) return { ok: false, response: Errors.unauthorized() };
  // Phase A-1: the "whole money area" kill switch. Webhooks and reconciliation don't come through here, so money arriving still lands.
  const paused = await moneyAreaPaused();
  if (paused) return { ok: false, response: jsonError(503, paused, "money_paused") };
  // Phase DEMO: a demo account can look at everything, but only change what the demo allows (server/demo/guard.ts).
  if (isDemoBlockedMoneyWrite(req.nextUrl.pathname, req.method) || isDemoHiddenMoneyRoute(req.nextUrl.pathname)) {
    const refused = await demoRefusal(session.userId);
    if (refused) return { ok: false, response: refused };
  }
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
  not_opened: { status: 403, message: "Open your BitKorra wallet first." },
  invalid_address: { status: 400, message: "That isn't a valid wallet address." },
  limit_reached: { status: 409, message: `You can link up to ${MAX_LINKED_WALLETS} wallets. Unlink one to add another.` },
  not_found: { status: 404, message: "That wallet isn't linked to your account." },
  invalid_nickname: { status: 400, message: "That nickname isn't allowed." },
  malformed: { status: 400, message: "That sign-in message isn't valid. Start again." },
  wrong_domain: { status: 400, message: "That sign-in message was made for a different site. Start again from BitKorra." },
  wrong_uri: { status: 400, message: "That sign-in message was made for a different site. Start again from BitKorra." },
  wrong_chain: { status: 400, message: "That sign-in message is for a different network. BitKorra only uses Sepolia." },
  expired: { status: 400, message: "That sign-in message expired. Start again." },
  not_yet_valid: { status: 400, message: "That sign-in message isn't valid yet. Check your device's clock and start again." },
  nonce_unknown: { status: 400, message: "That sign-in message wasn't issued for you. Start again." },
  nonce_used: { status: 409, message: "That sign-in message was already used. Start again." },
  message_mismatch: { status: 400, message: "The signed message doesn't match the one BitKorra sent. Start again." },
  bad_signature: { status: 400, message: "That signature doesn't match this wallet. Sign with the wallet you're linking." },
  linked_elsewhere: { status: 409, message: "This wallet is already linked to another BitKorra account." },
  chain_unavailable: { status: 503, message: "Couldn't reach the Sepolia network. Try again in a minute." },
};

export function walletFailure(failure: WalletFailure): Response {
  if (failure.reason === "rate_limited") return Errors.rateLimited(failure.resetAt);
  const known = FAILURES[failure.reason];
  return jsonError(known.status, known.message, failure.reason);
}

// Phase I-4: the in-app wallet and the Beryva lock.
const LOCK_FAILURES: Record<Exclude<LockReason, "rate_limited">, { status: number; message: string }> = {
  not_opened: { status: 403, message: "Open your BitKorra wallet first." },
  no_wallet: { status: 404, message: "You don't have a BitKorra wallet yet." },
  wallet_exists: { status: 409, message: "You already have a BitKorra wallet." },
  locked: { status: 423, message: "BitKorra is locked. Unlock it to continue." },
  challenge_invalid: { status: 409, message: "That request expired or was already used. Try again." },
  bad_device_signature: { status: 403, message: "This device couldn't be checked. Restore your wallet on it again." },
  device_unknown: { status: 404, message: "This device isn't set up for your BitKorra wallet." },
  device_revoked: { status: 403, message: "This device was removed from your BitKorra wallet. Unlock with a passkey or your recovery phrase to set it up again." },
  pin_not_set: { status: 409, message: "There's no PIN on this device yet." },
  pin_disabled: { status: 403, message: `The PIN on this device was turned off after ${PIN_LIMITS.wipeAfter} wrong tries. Unlock with a passkey or your recovery phrase, then set a new PIN.` },
  pin_locked: { status: 429, message: "Too many wrong PINs. Wait before trying again." },
  bad_input: { status: 400, message: "That request isn't valid." },
  bad_proof: { status: 403, message: "That didn't open your wallet. Try again." },
  phrase_mismatch: { status: 400, message: "That recovery phrase belongs to a different wallet. Check the words and try again." },
  no_slot: { status: 409, message: "This passkey can unlock BitKorra but can't open your wallet on its own. Use your PIN instead." },
  no_passkey: { status: 404, message: "There's no passkey for your BitKorra wallet yet." },
  passkey_failed: { status: 400, message: "That passkey couldn't be checked. Try again." },
  passkey_unknown: { status: 404, message: "That passkey isn't set up for your BitKorra wallet." },
  passkey_limit: { status: 409, message: "You have the most passkeys allowed. Remove one to add another." },
  elevation_required: { status: 403, message: "Unlock again to add a passkey." },
  start_over_pending: { status: 409, message: "Starting over is already in progress." },
  no_start_over: { status: 404, message: "There's no start over to cancel." },
  code_invalid: { status: 400, message: "That code isn't right. Check the email and try again." },
  code_expired: { status: 400, message: "That code expired or was used too many times. Ask for a new one." },
  server_misconfigured: { status: 503, message: "BitKorra isn't set up on this server yet." },
  send_unknown: { status: 409, message: "This send can't be confirmed anymore. Start it again." },
  gate_not_set: { status: 409, message: "Your passkey can't confirm sends on this device yet. Use your PIN, then turn it on in BitKorra security." },
};

/** Phase I-5: a send that can't go ahead. The message comes from the service (it often names amounts). */
const SEND_STATUS: Record<Exclude<SendReason, "rate_limited">, number> = {
  not_opened: 403,
  no_wallet: 404,
  locked: 423,
  bad_input: 400,
  invalid_address: 400,
  self_send: 400,
  recipient_not_found: 404,
  recipient_no_wallet: 409,
  not_in_chat: 403,
  cannot_message: 403,
  limit_per_send: 422,
  limit_daily: 422,
  linked_unknown: 404,
  not_found: 404,
  expired: 410,
  not_draft: 409,
  approval_required: 403,
  tx_changed: 409,
  wrong_signer: 400,
  malformed: 400,
  chain_unavailable: 503,
  insufficient: 422,
  needs_gas: 422,
  rent_recipient: 422,
  rent_sender: 422,
  too_small: 422,
  // Phase I-6: swaps.
  swap_unavailable: 503,
  approval_needed: 409,
  impact_too_high: 422,
  price_moved: 409,
  limit_per_swap: 422,
  limit_daily_swap: 422,
  no_liquidity: 503,
  // Phase A-1.
  paused: 503,
  frozen: 403,
  // Phase W-2.
  creator_step: 409,
};

export function sendFailure(failure: SendFailure): Response {
  if (failure.reason === "rate_limited") return Errors.rateLimited(failure.resetAt ?? new Date());
  return NextResponse.json(
    { error: { message: failure.message, code: failure.reason, ...(failure.recipient !== undefined ? { recipient: failure.recipient } : {}) } },
    { status: SEND_STATUS[failure.reason] }
  );
}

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

// Phase I-7: naira. The message comes from the service (it often names amounts and limits).
const NAIRA_STATUS: Record<Exclude<NairaReason, "rate_limited">, number> = {
  not_opened: 403,
  no_wallet: 404,
  locked: 423,
  tier_required: 403,
  no_account: 409,
  bad_input: 400,
  insufficient: 422,
  limit_per_transfer: 422,
  limit_daily: 422,
  limit_balance: 422,
  velocity: 429,
  new_device: 403,
  recipient_not_found: 404,
  recipient_not_ready: 409,
  self: 400,
  not_own_name: 403,
  account_not_found: 404,
  provider_unavailable: 503,
  provider_rejected: 502,
  payouts_not_ready: 503,
  not_found: 404,
  expired: 410,
  not_draft: 409,
  approval_required: 403,
  quote_expired: 410,
  quotes_unavailable: 503,
  too_small: 422,
  trade_limit: 422,
  trade_daily: 422,
  treasury_unavailable: 503,
  treasury_low: 503,
  kyc_failed: 422,
  kyc_order: 409,
  kyc_done: 409,
  busy: 409,
  // Phase A-1.
  paused: 503,
  frozen: 403,
};

export function nairaFailure(failure: NairaFailure): Response {
  if (failure.reason === "rate_limited") return Errors.rateLimited(failure.resetAt ?? new Date());
  return jsonError(NAIRA_STATUS[failure.reason], failure.message, failure.reason);
}

// Phase W-1: Beryl Names.
const NAME_STATUS: Record<NameActionReason, number> = {
  rate_limited: 429,
  bad_input: 400,
  not_opened: 403,
  no_wallet: 404,
  locked: 423,
  paused: 503,
  frozen: 403,
  not_your_wallet: 403,
  invalid_name: 400,
  reserved: 409,
  taken: 409,
  not_found: 404,
  not_owner: 403,
  no_primary: 409,
  bad_record: 400,
  bad_new_owner: 400,
  needs_sol: 402,
  unavailable: 503,
};

export function nameFailure(failure: NameActionFailure): Response {
  if (failure.reason === "rate_limited") return Errors.rateLimited(failure.resetAt ?? new Date());
  return NextResponse.json({ error: { message: failure.message, code: failure.reason, ...(failure.faucetUrl ? { faucetUrl: failure.faucetUrl } : {}) } }, { status: NAME_STATUS[failure.reason] });
}

const CREATOR_STATUS: Record<Exclude<CreatorFailure["reason"], "rate_limited">, number> = {
  bad_input: 400,
  not_found: 404,
  blocked: 403,
  creator_unavailable: 403,
  self: 400,
  paused: 503,
  frozen: 403,
  not_opened: 403,
  no_wallet: 403,
  locked: 423,
  not_your_wallet: 403,
  creator_no_wallet: 409,
  not_for_sale: 409,
  already_bought: 409,
  insufficient: 402,
  needs_gas: 402,
  not_registered: 409,
  not_draft: 409,
  bad_hash: 400,
  hash_used: 409,
  not_creator: 403,
  already_paid: 409,
  no_media: 400,
  ipfs_unavailable: 503,
  unavailable: 503,
};

/** Phase W-2: a tip, purchase or paid-post failure as a response (with the faucet link when it helps). */
export function creatorFailure(failure: CreatorFailure): Response {
  if (failure.reason === "rate_limited") return Errors.rateLimited(failure.resetAt ?? new Date());
  return NextResponse.json({ error: { message: failure.message, code: failure.reason, ...(failure.faucetUrl ? { faucetUrl: failure.faucetUrl } : {}) } }, { status: CREATOR_STATUS[failure.reason] });
}

// Phase I-8: the P2P market. The message comes from the service.
const P2P_STATUS: Record<Exclude<P2pReason, "rate_limited">, number> = {
  bad_input: 400,
  not_found: 404,
  forbidden: 403,
  blocked: 403,
  unavailable_user: 409,
  self: 400,
  paused: 503,
  frozen: 403,
  tier: 403,
  limit: 422,
  too_many_open: 409,
  not_opened: 403,
  no_wallet: 403,
  locked: 423,
  not_your_wallet: 403,
  bank_name: 422,
  ad_unavailable: 410,
  wrong_state: 409,
  insufficient: 402,
  needs_gas: 402,
  bad_hash: 400,
  unavailable: 503,
};

export function p2pFailure(failure: P2pFailure): Response {
  if (failure.reason === "rate_limited") return Errors.rateLimited(failure.resetAt ?? new Date());
  return jsonError(P2P_STATUS[failure.reason], failure.message, failure.reason);
}
