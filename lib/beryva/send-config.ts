import type { WalletAssetKey } from "@/lib/beryva/networks";

/**
 * Phase I-5: sending. Every limit and timing of a send lives here, in one
 * place (shared by the server, which enforces them, and the send screen,
 * which shows them up front: DESIGN_SPEC.md section 9, rule 8).
 *
 * Amounts are decimal strings in the asset's own unit ("1" ETH, "1000"
 * USDC) and are parsed to base units with BigInt, never floating point.
 */
export const SEND_LIMITS: Record<WalletAssetKey, { perSend: string; daily: string }> = {
  ETH: { perSend: "1", daily: "3" },
  USDC: { perSend: "1000", daily: "3000" },
  SOL: { perSend: "10", daily: "30" },
  BTC: { perSend: "0.05", daily: "0.2" },
};

/** The daily limit counts the last 24 hours (a rolling window), every send that didn't fail. */
export const DAILY_WINDOW_HOURS = 24;

/** A send that was reviewed but not confirmed stops working after this long. */
export const DRAFT_TTL_MINUTES = 15;

/** A lock check made for one send is good for this long, once. */
export const APPROVAL_TTL_SECONDS = 5 * 60;

/** The confirm page refreshes the transaction (gas, Solana blockhash) when it's older than this. */
export const PREPARE_FRESH_SECONDS = 45;

/** How often the server may ask a network about one pending transaction. */
export const STATUS_CHECK_SECONDS = 10;

/** Pending this long without the network knowing the transaction: it's dropped. */
export const DROPPED_AFTER_MINUTES: Record<"evm" | "sol" | "btc", number> = { evm: 30, sol: 3, btc: 24 * 60 };

/** Bitcoin fee speeds: the Esplora confirmation target (blocks) for each, and what to tell people. */
export type BtcSpeed = "slow" | "normal" | "fast";
export const BTC_SPEEDS: Record<BtcSpeed, { label: string; targetBlocks: number; time: string }> = {
  slow: { label: "Slow", targetBlocks: 144, time: "within a day" },
  normal: { label: "Normal", targetBlocks: 6, time: "about an hour" },
  fast: { label: "Fast", targetBlocks: 2, time: "about 20 minutes" },
};
/** Bitcoin nodes won't relay less than 1 sat per vbyte. */
export const BTC_MIN_FEE_RATE = 1;
/** Outputs below this many satoshis are refused by nodes ("dust"). */
export const BTC_DUST_SATS = 546n;

/** Rough time to the first confirmation, for the review screen. */
export const ESTIMATED_TIME: Record<"evm" | "sol", string> = {
  evm: "about 15 to 30 seconds",
  sol: "a few seconds",
};

/**
 * Gas for a plain ETH transfer to an existing account: the least an ETH send
 * gets. ETH and USDC gas is always estimated by the network; an estimate
 * above this is padded by GAS_PADDING_PERCENT.
 */
export const ETH_TRANSFER_GAS = 21_000n;
export const GAS_PADDING_PERCENT = 20n;

/** Solana: the fixed fee per signature, and the compute budget for a transfer with a priority fee. */
export const SOL_SIGNATURE_FEE = 5_000n;
export const SOL_COMPUTE_UNIT_LIMIT = 600;
/**
 * A small priority fee on every SOL send (micro-lamports per compute unit:
 * 20,000 × 600 units = 12 lamports). Devnet drops transactions without one
 * when it's busy (seen in the I-5 live tests); busier times pay the median.
 */
export const SOL_MIN_PRIORITY_PRICE = 20_000n;

/** Rate limits for the send, history and receipt routes (per user, fixed windows). */
export const SEND_RATE_LIMITS = {
  recipient: { limit: 30, windowSeconds: 10 * 60 },
  draft: { limit: 30, windowSeconds: 10 * 60 },
  prepare: { limit: 40, windowSeconds: 10 * 60 },
  submit: { limit: 20, windowSeconds: 10 * 60 },
  external: { limit: 20, windowSeconds: 10 * 60 },
  cancel: { limit: 40, windowSeconds: 10 * 60 },
  history: { limit: 30, windowSeconds: 60 },
  receipt: { limit: 120, windowSeconds: 60 },
  payment: { limit: 240, windowSeconds: 60 },
  settings: { limit: 20, windowSeconds: 10 * 60 },
  /** Plain reads: the limits and the send-by-username setting. */
  read: { limit: 120, windowSeconds: 60 },
  invite: { limit: 10, windowSeconds: 60 * 60 },
  gate: { limit: 20, windowSeconds: 10 * 60 },
  btcChange: { limit: 10, windowSeconds: 60 * 60 },
} as const;
