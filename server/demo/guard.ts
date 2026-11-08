import { jsonError } from "@/server/lib/api-response";
import { isDemoVisitor } from "@/server/demo/realm";
import { DEMO_TEXT } from "@/server/demo/config";

/**
 * Phase DEMO: what a demo account can't do, decided on the server.
 *
 * Money (`/api/beryva`): every change to naira, the P2P market, linked
 * wallets, the wallet's lock and keys, and making or changing paid posts
 * is refused. So is the real people's submit route: a demo account's
 * actions only go out through the demo signer (/api/beryva/demo/...),
 * which checks the caps. Reading stays open, so every screen can be seen.
 */
const BLOCKED_MONEY_WRITES: RegExp[] = [
  /^\/api\/beryva\/naira(\/|$)/,
  /^\/api\/beryva\/p2p(\/|$)/,
  /^\/api\/beryva\/wallets(\/|$)/,
  /^\/api\/beryva\/keys\/(?!lock$)/,
  /^\/api\/beryva\/sends\/[^/]+\/(submit|external)$/,
  /^\/api\/beryva\/creator\/paid-posts(\/|$)/,
  /^\/api\/beryva\/creator\/payments\/[^/]+\/external$/,
  /^\/api\/beryva\/names\/actions\/external$/,
  /^\/api\/beryva\/swaps\/[^/]+\/external$/,
];

/**
 * Naira isn't part of the demo at all (no phone, no bank account, no
 * KYC), so a demo account can't even read it: every method is refused,
 * and the naira pages send it back to the wallet.
 */
const HIDDEN_FROM_DEMO: RegExp[] = [/^\/api\/beryva\/naira(\/|$)/];

export function isDemoHiddenMoneyRoute(pathname: string): boolean {
  return HIDDEN_FROM_DEMO.some((re) => re.test(pathname));
}

export function isDemoBlockedMoneyWrite(pathname: string, method: string): boolean {
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return false;
  return BLOCKED_MONEY_WRITES.some((re) => re.test(pathname));
}

/** A 403 for a demo visitor trying something outside the demo, or null to go ahead. */
export async function demoRefusal(userId: string, message: string = DEMO_TEXT.notInDemo): Promise<Response | null> {
  if (!(await isDemoVisitor(userId))) return null;
  return jsonError(403, message, "demo_account");
}
