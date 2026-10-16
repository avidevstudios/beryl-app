/** Phase I-3: Beryva limits, shared by the server and the wallet screen. */

/** Linked outside wallets per Beryl user. */
export const MAX_LINKED_WALLETS = 5;

/** A sign-in message (SIWE nonce) must be signed and sent back within this time, once. */
export const LINK_NONCE_TTL_MINUTES = 10;

export const WALLET_NICKNAME_MAX = 32;

/** Balances are cached this long on the server, so refreshing can't hammer the RPC. */
export const BALANCE_CACHE_SECONDS = 15;

/**
 * Which "this is a test network" notice the person agreed to when opening
 * Beryva. Bump it when the notice changes in a way people must agree to again.
 */
export const TESTNET_NOTICE_VERSION = "2026-10-testnet-1";

/** Per user, fixed windows (server/lib/rate-limit.ts). */
export const BERYVA_RATE_LIMITS = {
  open: { limit: 10, windowSeconds: 60 * 60 },
  nonce: { limit: 10, windowSeconds: 10 * 60 },
  link: { limit: 10, windowSeconds: 10 * 60 },
  unlink: { limit: 10, windowSeconds: 10 * 60 },
  edit: { limit: 30, windowSeconds: 10 * 60 },
  balances: { limit: 30, windowSeconds: 60 },
} as const;
