import { connectToDatabase } from "@/lib/mongodb";
import { BeryvaPriceCache } from "@/models/beryva/BeryvaPriceCache";
import { rateLimiter } from "@/server/lib/rate-limit";
import { fail, type LockFailure } from "@/server/beryva/lock/lock.service";
import { priceSource, type SpotPrice } from "@/server/beryva/prices/coingecko";
import { CHART_MAX_POINTS, CHART_RANGES, COINGECKO_BUDGET, PRICE_RATE_LIMITS, RATE_SOURCE, SPOT_CACHE_SECONDS, type ChartRange } from "@/lib/beryva/price-config";
import { WALLET_ASSET_KEYS, type WalletAssetKey } from "@/lib/beryva/networks";

/**
 * Phase I-6: prices for the portfolio and the asset pages, on the server
 * only (lib/beryva/price-config.ts):
 *
 * - Each answer is cached in the database (BeryvaPriceCache) for every
 *   server instance: spot prices SPOT_CACHE_SECONDS, charts per range.
 * - Calls to the API, all users together, are capped by COINGECKO_BUDGET.
 *   Over the cap, or when the API doesn't answer, the last answer is shown
 *   with its time ("stale"). With no answer yet, prices are unavailable and
 *   the screens say so; balances still show.
 * - Charts are in USD; the client converts to NGN with `usdToNgn`.
 */
export interface AssetPriceView {
  asset: WalletAssetKey;
  usd: number;
  ngn: number;
  change24h: { usd: number | null; ngn: number | null };
}

export interface PricesView {
  prices: AssetPriceView[];
  /** Naira per US dollar, from the same answer (indicative). */
  usdToNgn: number;
  source: string;
  updatedAt: string;
  stale: boolean;
}

export interface ChartView {
  asset: WalletAssetKey;
  range: ChartRange;
  /** [time in ms, USD price], oldest first. */
  points: [number, number][];
  updatedAt: string;
  stale: boolean;
}

export class PricesUnavailableError extends Error {
  constructor() {
    super("Prices aren't available right now. Balances are still up to date. Try again in a few minutes.");
    this.name = "PricesUnavailableError";
  }
}

async function cached<T>(key: string, maxAgeSeconds: number, fetcher: () => Promise<T>): Promise<{ data: T; fetchedAt: Date; stale: boolean }> {
  await connectToDatabase();
  const row = await BeryvaPriceCache.findOne({ key }).lean();
  if (row && Date.now() - row.fetchedAt.getTime() < maxAgeSeconds * 1000) return { data: row.data as T, fetchedAt: row.fetchedAt, stale: false };
  const budget = await rateLimiter.consume("beryva-coingecko", COINGECKO_BUDGET.limit, COINGECKO_BUDGET.windowSeconds);
  if (budget.allowed) {
    try {
      const data = await fetcher();
      const fetchedAt = new Date();
      await BeryvaPriceCache.updateOne({ key }, { $set: { data, fetchedAt } }, { upsert: true });
      return { data, fetchedAt, stale: false };
    } catch (err) {
      if (!row) throw new PricesUnavailableError();
      // eslint-disable-next-line no-console
      console.error("[beryva] price API didn't answer; showing the last prices.", err instanceof Error ? err.message : err);
    }
  }
  if (!row) throw new PricesUnavailableError();
  return { data: row.data as T, fetchedAt: row.fetchedAt, stale: true };
}

/** Evenly spaced points, always keeping the first and the last. */
export function thin(points: [number, number][], max = CHART_MAX_POINTS): [number, number][] {
  if (points.length <= max) return points;
  const out: [number, number][] = [];
  const step = (points.length - 1) / (max - 1);
  for (let i = 0; i < max; i++) out.push(points[Math.round(i * step)]!);
  return out;
}

async function priceLimited(key: keyof typeof PRICE_RATE_LIMITS, userId: string): Promise<LockFailure | null> {
  const { limit, windowSeconds } = PRICE_RATE_LIMITS[key];
  const result = await rateLimiter.consume(`beryva-price-${key}:${userId}`, limit, windowSeconds);
  return result.allowed ? null : fail("rate_limited", { resetAt: result.resetAt });
}

export async function readPrices(): Promise<PricesView> {
  const { data, fetchedAt, stale } = await cached<Record<WalletAssetKey, SpotPrice>>("spot", SPOT_CACHE_SECONDS, () => priceSource().spot());
  const eth = data.ETH;
  return {
    prices: WALLET_ASSET_KEYS.map((asset) => ({ asset, usd: data[asset].usd, ngn: data[asset].ngn, change24h: { usd: data[asset].usdChange24h, ngn: data[asset].ngnChange24h } })),
    usdToNgn: eth.ngn / eth.usd,
    source: RATE_SOURCE,
    updatedAt: fetchedAt.toISOString(),
    stale,
  };
}

export async function getPrices(userId: string): Promise<{ ok: true; prices: PricesView } | LockFailure | { ok: false; reason: "unavailable"; message: string }> {
  const denied = await priceLimited("prices", userId);
  if (denied) return denied;
  try {
    return { ok: true, prices: await readPrices() };
  } catch (err) {
    if (err instanceof PricesUnavailableError) return { ok: false, reason: "unavailable", message: err.message };
    throw err;
  }
}

export async function getChart(
  userId: string,
  asset: WalletAssetKey,
  range: ChartRange
): Promise<{ ok: true; chart: ChartView } | LockFailure | { ok: false; reason: "unavailable"; message: string }> {
  const denied = await priceLimited("chart", userId);
  if (denied) return denied;
  const r = CHART_RANGES[range];
  try {
    const { data, fetchedAt, stale } = await cached<[number, number][]>(`chart:${asset}:${range}`, r.cacheSeconds, async () => thin(await priceSource().chart(asset, r.days)));
    return { ok: true, chart: { asset, range, points: data, updatedAt: fetchedAt.toISOString(), stale } };
  } catch (err) {
    if (err instanceof PricesUnavailableError) return { ok: false, reason: "unavailable", message: err.message };
    throw err;
  }
}
