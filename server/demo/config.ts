import type { WalletAssetKey } from "@/lib/beryva/networks";

/**
 * Phase DEMO: every number of demo mode in one place.
 *
 * A demo account lives 24 hours, then the daily job deletes it. Its money
 * actions are signed by the server for its pool wallet, so they're capped
 * hard: tiny amounts per action, a few actions a day per account, and a
 * daily ceiling across every demo account together. Test networks only.
 */
export const DEMO_TTL_HOURS = 24;
export const DEMO_TTL_MS = DEMO_TTL_HOURS * 60 * 60 * 1000;

/** A visitor holding a pool wallet but gone this long can lose it to a new visitor (their account is deleted early). */
export const DEMO_RECLAIM_IDLE_MS = 60 * 60 * 1000;

/** Pool slot numbers (models/demo/DemoSlot.ts). */
export const DEMO_BANK_SLOT = 0;
export const DEMO_CAST_SLOT_BASE = 1000;
export const DEMO_MAX_VISITOR_SLOTS = 999;

/**
 * The most one demo action may move, per asset, in base units. Bitcoin isn't
 * funded in the pool, so it's 0: a demo BTC send is refused with a clear message.
 */
export const DEMO_PER_ACTION: Record<WalletAssetKey, bigint> = {
  ETH: 100_000_000_000_000n, // 0.0001 ETH
  USDC: 100_000n, // 0.1 USDC
  SOL: 2_000_000n, // 0.002 SOL
  BTC: 0n,
};

/** Shown to people in the send form and the error messages. */
export const DEMO_PER_ACTION_TEXT: Record<WalletAssetKey, string> = {
  ETH: "0.0001 ETH",
  USDC: "0.1 USDC",
  SOL: "0.002 SOL",
  BTC: "no BTC",
};

/** Money actions (sends, tips, unlocks, swaps, name changes) per demo account per day, and across all demo accounts. */
export const DEMO_ACTIONS_PER_ACCOUNT_PER_DAY = 10;
export const DEMO_ACTIONS_PER_DAY_TOTAL = 300;

export const DEMO_RATE_LIMITS = {
  /** "Try the demo" per IP address. */
  startPerIp: { limit: 5, windowSeconds: 60 * 60 },
  /** New demo accounts across everyone, so a script can't empty the pool or fill the database. */
  startTotal: { limit: 120, windowSeconds: 60 * 60 },
  /** Moving between Beryl and BitKorra. */
  handoff: { limit: 30, windowSeconds: 10 * 60 },
  /** Signing a reviewed action. */
  confirm: { limit: 20, windowSeconds: 10 * 60 },
} as const;

/** A hand-off code lasts this long and is used once. */
export const DEMO_HANDOFF_TTL_SECONDS = 60;

/** Copy used by every refusal, so the words stay the same everywhere. */
export const DEMO_TEXT = {
  notInDemo: "That isn't part of the demo. Make your own account to try it.",
  signIn: "Demo accounts can't change how they sign in. Make your own account to add an email or a wallet.",
  noWallet: "All demo wallets are in use right now. Chats and posts work; try the wallet again in a few minutes.",
  limitAction: (asset: WalletAssetKey) =>
    asset === "BTC" ? "Bitcoin isn't funded in the demo. Try ETH, USDC or SOL." : `Demo sends are capped at ${DEMO_PER_ACTION_TEXT[asset]} each.`,
  limitDay: `A demo account can make ${DEMO_ACTIONS_PER_ACCOUNT_PER_DAY} money actions a day. Make your own account to keep going.`,
  limitTotal: "The demo has used its test coins for today. Try again tomorrow, or make your own account.",
  busy: "Too many demo accounts were opened just now. Try again in a few minutes.",
  uploads: "Photos, videos and files can't be uploaded from a demo account. Text, chats and the wallet all work.",
} as const;
