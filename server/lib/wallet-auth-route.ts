import type { NextRequest } from "next/server";
import { Errors, jsonError } from "@/server/lib/api-response";
import type { WalletAuthFailure, WalletAuthReason } from "@/server/services/wallet-auth.service";
import type { SignInChain } from "@/models/SignInWallet";

/** Phase W-1: shared by the wallet sign-in and sign-in wallet routes. */
const STATUS: Record<WalletAuthReason, number> = {
  rate_limited: 429,
  invalid_address: 400,
  malformed: 400,
  wrong_domain: 400,
  wrong_uri: 400,
  wrong_chain: 400,
  expired: 400,
  not_yet_valid: 400,
  nonce_unknown: 400,
  nonce_used: 409,
  message_mismatch: 400,
  bad_signature: 400,
  chain_unavailable: 503,
  restricted: 403,
  linked_elsewhere: 409,
  limit_reached: 409,
  not_found: 404,
  last_sign_in_method: 409,
};

export function walletAuthFailure(f: WalletAuthFailure): Response {
  if (f.reason === "rate_limited") return Errors.rateLimited(f.resetAt ?? new Date());
  return jsonError(STATUS[f.reason], f.message, f.reason);
}

export function chainOf(v: unknown): SignInChain | null {
  return v === "ethereum" || v === "solana" ? v : null;
}

export function ipOf(req: NextRequest): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}
