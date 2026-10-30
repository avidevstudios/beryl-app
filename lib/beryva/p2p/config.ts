import type { KycTier } from "@/lib/beryva/naira/config";

/**
 * Phase I-8: the P2P marketplace. The one place its contracts, limits and
 * rules live in the app. Escrow sources: solana/programs/beryl-escrow and
 * contracts/src/BerylEscrow.sol; deployments: docs/contracts.md.
 * Test networks and sandboxes only.
 */
export const ESCROW_PROGRAM_ID = "8wDapxboCTEKfBzNQzrzZUnspmTixKFfCuNmUuQLrcDA";
export const SEPOLIA_ESCROW = {
  address: "0xe5E5beEf9820615d606753e490554ef77BfCd6F8",
  deployBlock: 12_023_611n,
} as const;

export type P2pChain = "solana" | "sepolia";
export type P2pAsset = "SOL" | "ETH" | "USDC";
export const P2P_ASSETS: Record<P2pChain, P2pAsset[]> = { solana: ["SOL", "USDC"], sepolia: ["ETH", "USDC"] };

/** Must match MAX_FEE_BPS in the program and the contract. */
export const P2P_MAX_FEE_BPS = 200;

export const PAYMENT_WINDOWS = [15, 30, 60] as const;
export type PaymentWindow = (typeof PAYMENT_WINDOWS)[number];
export type PaymentMethod = "bank" | "naira_balance";
export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = { bank: "Bank transfer", naira_balance: "BitKorra naira balance" };

/** How long a seller has to fund the escrow after an order opens, before it expires. */
export const FUND_WITHIN_MINUTES = 15;
/** Extra minutes on the on-chain deadline past the payment window, for the network. */
export const DEADLINE_SLACK_MINUTES = 5;

/** Floating prices: at most this far from CoinGecko's NGN price, either way. */
export const FLOAT_MARGIN_MAX_PERCENT = 20;

/**
 * Per-order and 24-hour limits in naira (kobo), by KYC tier. Ads need Tier 2;
 * taking an order needs Tier 1.
 */
export const P2P_LIMITS: Record<KycTier, { perOrder: number; daily: number } | null> = {
  0: null,
  1: { perOrder: 50_000_00, daily: 100_000_00 },
  2: { perOrder: 500_000_00, daily: 1_000_000_00 },
  3: { perOrder: 2_000_000_00, daily: 5_000_000_00 },
};
export const AD_MIN_TIER: KycTier = 2;
export const TAKE_MIN_TIER: KycTier = 1;

/** New people: until they finish this many orders (or their account is this old), smaller orders. */
export const NEW_USER = { completedOrders: 3, accountDays: 7, perOrder: 20_000_00 };
export const MAX_OPEN_ORDERS = 3;
export const MAX_ACTIVE_ADS = 5;

/** Ads pause themselves for a merchant with a low completion rate or repeated disputes. */
export const AUTO_PAUSE = { minOrders: 10, minCompletionPercent: 80, disputesLost30d: 2 };

/** Resolving a dispute above this (naira, kobo) needs a second admin. */
export const FOUR_EYES_RESOLVE_KOBO = 200_000_00;

export const TERMS_MAX = 600;
export const CHAT_MAX = 1_000;

export const P2P_RATE_LIMITS = {
  ad: { limit: 20, windowSeconds: 3600 },
  order: { limit: 20, windowSeconds: 3600 },
  step: { limit: 60, windowSeconds: 600 },
  chat: { limit: 60, windowSeconds: 60 },
  evidence: { limit: 10, windowSeconds: 3600 },
  read: { limit: 240, windowSeconds: 60 },
} as const;

export const NEVER_RELEASE_EARLY = "Never release before the money is in your account. Check your bank or naira balance yourself, not a screenshot.";
