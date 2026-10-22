import type { WalletAssetKey } from "@/lib/beryva/networks";

/**
 * Phase I-6: prices and the portfolio. Prices come from CoinGecko's Demo
 * API (owner decision, 2026-10-22), fetched on the server only, cached in
 * the database for every server instance, and never called from the
 * browser.
 *
 * Test coins have no real value. Values are worked out from the mainnet
 * price of the same coin, for display only, and every screen that shows
 * one says so (TEST_COINS_NOTE).
 *
 * The Demo plan allows 10,000 calls a month (about 13 an hour) and 30 a
 * minute. The caches below and COINGECKO_BUDGET keep Beryl under that,
 * however many people look: one call refreshes all four spot prices, and
 * charts are fetched in USD only (NGN is converted at the current rate).
 */
export const COINGECKO_IDS: Record<WalletAssetKey, string> = {
  ETH: "ethereum",
  USDC: "usd-coin",
  SOL: "solana",
  BTC: "bitcoin",
};

export type Currency = "usd" | "ngn";
export const CURRENCIES: Currency[] = ["ngn", "usd"];

/** Spot prices (USD, NGN, 24h change) are fetched again after this long: at most 6 calls an hour. */
export const SPOT_CACHE_SECONDS = 10 * 60;

export type ChartRange = "24h" | "7d" | "1m" | "1y";
export const CHART_RANGES: Record<ChartRange, { label: string; days: number; cacheSeconds: number }> = {
  "24h": { label: "24H", days: 1, cacheSeconds: 60 * 60 },
  "7d": { label: "7D", days: 7, cacheSeconds: 6 * 60 * 60 },
  "1m": { label: "1M", days: 30, cacheSeconds: 12 * 60 * 60 },
  "1y": { label: "1Y", days: 365, cacheSeconds: 24 * 60 * 60 },
};
export const CHART_RANGE_KEYS = Object.keys(CHART_RANGES) as ChartRange[];

/** Charts are thinned to at most this many points (enough for any screen width). */
export const CHART_MAX_POINTS = 180;

/**
 * All calls to CoinGecko, for the whole server, per hour. Spot prices take
 * up to 6 and charts (16 of them, mostly cached for hours) about 5 at
 * worst, so 12 keeps a month under 9,000. Past it, the last prices are
 * shown with the time they're from.
 */
export const COINGECKO_BUDGET = { limit: 12, windowSeconds: 60 * 60 } as const;

/** Per-user limits of the price routes. */
export const PRICE_RATE_LIMITS = {
  prices: { limit: 60, windowSeconds: 60 },
  chart: { limit: 60, windowSeconds: 60 },
} as const;

/** Shown wherever a value appears. */
export const TEST_COINS_NOTE = "Test coins have no real value. Values use the real coin's price, for display only.";
/** Where the naira rate comes from (named on screen). */
export const RATE_SOURCE = "CoinGecko";
