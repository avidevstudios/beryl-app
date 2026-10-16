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
export const TESTNET_NOTICE_VERSION = "2026-10-testnet-2";

/** Per user, fixed windows (server/lib/rate-limit.ts). */
export const BERYVA_RATE_LIMITS = {
  open: { limit: 10, windowSeconds: 60 * 60 },
  nonce: { limit: 10, windowSeconds: 10 * 60 },
  link: { limit: 10, windowSeconds: 10 * 60 },
  unlink: { limit: 10, windowSeconds: 10 * 60 },
  edit: { limit: 30, windowSeconds: 10 * 60 },
  balances: { limit: 30, windowSeconds: 60 },
  // Phase I-4: the in-app wallet and the Beryva lock.
  keysStatus: { limit: 120, windowSeconds: 60 },
  challenge: { limit: 40, windowSeconds: 10 * 60 },
  pinEvaluate: { limit: 20, windowSeconds: 10 * 60 },
  proof: { limit: 40, windowSeconds: 10 * 60 },
  setup: { limit: 10, windowSeconds: 60 * 60 },
  device: { limit: 10, windowSeconds: 60 * 60 },
  passkey: { limit: 30, windowSeconds: 10 * 60 },
  manage: { limit: 30, windowSeconds: 10 * 60 },
  startOverCode: { limit: 3, windowSeconds: 60 * 60 },
  startOver: { limit: 10, windowSeconds: 60 * 60 },
  assets: { limit: 30, windowSeconds: 60 },
} as const;

/**
 * Phase I-4: the Beryva lock's timings and PIN limits (owner decisions,
 * 2026-10-16; docs/beryva-key-design.md sections 4.3 to 4.5 and 6.7).
 */
export const LOCK_TIMINGS = {
  /** No activity in the Wallet area for this long locks it. */
  idleMinutes: 5,
  /** An unlock lasts at most this long, active or not. */
  totalMinutes: 30,
  /** The tab hidden this long locks it. */
  hiddenSeconds: 60,
} as const;

export const PIN_LIMITS = {
  /** After this many wrong PINs in a row, a short wait. */
  firstWaitAfter: 5,
  firstWaitMinutes: 5,
  secondWaitAfter: 8,
  secondWaitMinutes: 60,
  /** After this many, the server deletes the device's OPRF key: the PIN on that device is gone for good. */
  wipeAfter: 10,
} as const;

/** "Start over" (a new wallet replacing the old one) waits this long, and can be cancelled meanwhile. */
export const START_OVER_WAIT_HOURS = 72;

/** Server challenges (PIN, proofs, passkeys) are single-use and expire after this long. */
export const KEY_CHALLENGE_TTL_SECONDS = 5 * 60;

/** A fresh lock check allows one sensitive step (adding a passkey) within this time. */
export const ELEVATION_TTL_SECONDS = 3 * 60;

/** Most passkeys per wallet. */
export const MAX_PASSKEYS = 10;
