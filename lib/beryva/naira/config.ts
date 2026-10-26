/**
 * Phase I-7: naira accounts, KYC, transfers and buying and selling crypto
 * with naira. Every limit, fee and timing lives here, in one place, shared
 * by the server (which enforces them) and the screens (which show them up
 * front: DESIGN_SPEC.md section 9, rule 8).
 *
 * Money is in kobo (1 naira = 100 kobo), always whole numbers. Nothing
 * here touches real money: naira runs on partner sandboxes and simulators
 * until the "real naira" pause point (docs/INTEGRATION_PLAN.md section 13).
 */

export const KOBO_PER_NAIRA = 100;
/** ₦ amount in kobo. Only for writing config values readably. */
const naira = (n: number) => n * KOBO_PER_NAIRA;

// ---------------------------------------------------------------------------
// KYC tiers

export type KycTier = 0 | 1 | 2 | 3;

export interface TierLimits {
  /** Most a naira balance may hold. Null = no cap. Deposits from banks are never refused, only incoming Beryva transfers. */
  maxBalance: number | null;
  /** Most that can leave the balance in one go (a transfer or a payout, before the fee). */
  perTransfer: number;
  /** Most that can leave the balance in any 24 hours (transfers, payouts and buys). */
  dailyOut: number;
  /** Buying and selling crypto with naira. Null = not allowed at this tier. */
  trade: { perOrder: number; daily: number } | null;
}

/**
 * Modelled on the CBN's tiered KYC: Tier 1 is small (phone and email),
 * Tier 2 adds a BVN or NIN and a selfie, Tier 3 adds proof of address.
 */
export const TIER_LIMITS: Record<KycTier, TierLimits> = {
  0: { maxBalance: 0, perTransfer: 0, dailyOut: 0, trade: null },
  1: { maxBalance: naira(300_000), perTransfer: naira(50_000), dailyOut: naira(50_000), trade: null },
  2: { maxBalance: naira(5_000_000), perTransfer: naira(500_000), dailyOut: naira(1_000_000), trade: { perOrder: naira(500_000), daily: naira(1_000_000) } },
  3: { maxBalance: null, perTransfer: naira(2_000_000), dailyOut: naira(5_000_000), trade: { perOrder: naira(2_000_000), daily: naira(5_000_000) } },
};

/** What each tier asks for, in the order the verify screen shows it. */
export const TIER_REQUIREMENTS: Record<1 | 2 | 3, string> = {
  1: "Your email and a verified phone number",
  2: "Your BVN or NIN, and a selfie",
  3: "Proof of your address",
};

/** The least tier for each naira feature. */
export const NAIRA_MIN_TIER = 1 as const;
export const TRADE_MIN_TIER = 2 as const;

// ---------------------------------------------------------------------------
// Fees

/** Sending naira to another Beryva user is free. Bank payouts pay a flat fee by size (like NIP charges). */
export const BANK_PAYOUT_FEES: { upTo: number | null; fee: number }[] = [
  { upTo: naira(5_000), fee: naira(10) },
  { upTo: naira(50_000), fee: naira(25) },
  { upTo: null, fee: naira(50) },
];

export function bankPayoutFee(amount: number): number {
  for (const band of BANK_PAYOUT_FEES) if (band.upTo === null || amount <= band.upTo) return band.fee;
  return BANK_PAYOUT_FEES[BANK_PAYOUT_FEES.length - 1]!.fee;
}

/** Smallest transfer or payout. */
export const MIN_TRANSFER = naira(100);

// ---------------------------------------------------------------------------
// Fraud checks

/** Outgoing naira (transfers, payouts, buys) per user: at most this many. */
export const VELOCITY = { perHour: 10, perDay: 30 } as const;

/**
 * A device signed in less than this long ago can't move this much or more
 * in one go (a stolen session on a new device can't empty the balance).
 */
export const NEW_DEVICE_COOLING = { hours: 24, largeAmount: naira(100_000) } as const;

// ---------------------------------------------------------------------------
// Timings

/** A reviewed transfer or payout that wasn't confirmed stops working after this long. */
export const NAIRA_DRAFT_TTL_MINUTES = 15;
/** A buy or sell quote holds its rate this long. */
export const QUOTE_TTL_SECONDS = 60;
/** How often a processing payout or order may be checked with its provider. */
export const NAIRA_STATUS_CHECK_SECONDS = 15;
/** How far back reconciliation reads the provider's deposits. */
export const RECONCILE_LOOKBACK_HOURS = 48;

// ---------------------------------------------------------------------------
// Buying and selling crypto

/** Crypto that can be bought and sold for naira. USDT is shown as coming later (Beryva has no USDT on its test networks). */
export const TRADE_ASSETS = ["USDC", "BTC"] as const;
export type TradeAsset = (typeof TRADE_ASSETS)[number];
export const TRADE_COMING_LATER = ["USDT"] as const;

/** Smallest buy or sell, in naira value. */
export const MIN_TRADE = naira(1_000);

/**
 * The simulated crypto desk (until Busha after company registration): the
 * real coin's NGN price from CoinGecko, with a spread each way and a fee.
 */
export const SIMULATED_DESK = { spreadBps: 50, feeBps: 100, minFee: naira(100) } as const;

// ---------------------------------------------------------------------------
// Rate limits (per user, fixed windows)

export const NAIRA_RATE_LIMITS = {
  read: { limit: 120, windowSeconds: 60 },
  account: { limit: 10, windowSeconds: 60 * 60 },
  kyc: { limit: 10, windowSeconds: 60 * 60 },
  banks: { limit: 30, windowSeconds: 60 },
  resolve: { limit: 20, windowSeconds: 10 * 60 },
  draft: { limit: 30, windowSeconds: 10 * 60 },
  confirm: { limit: 20, windowSeconds: 10 * 60 },
  quote: { limit: 60, windowSeconds: 60 },
  order: { limit: 20, windowSeconds: 10 * 60 },
  statement: { limit: 10, windowSeconds: 10 * 60 },
  pull: { limit: 6, windowSeconds: 60 },
  simulate: { limit: 20, windowSeconds: 10 * 60 },
  /** Per IP: provider webhooks. */
  webhook: { limit: 600, windowSeconds: 60 },
  /** Per IP: the reconciliation route. */
  reconcile: { limit: 10, windowSeconds: 60 * 60 },
} as const;
