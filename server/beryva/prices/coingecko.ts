import { COINGECKO_IDS } from "@/lib/beryva/price-config";
import { WALLET_ASSET_KEYS, type WalletAssetKey } from "@/lib/beryva/networks";

/**
 * Phase I-6: CoinGecko's API (owner decision, 2026-10-22), server-only.
 *
 * COINGECKO_API_KEY is a Demo plan key (a secret, sent in the
 * x-cg-demo-api-key header, never to the browser or into an error
 * message). Without it, development uses CoinGecko's keyless public API
 * (lower limits) and production reports prices as unavailable.
 *
 * Answers are checked before use: only finite, positive prices count.
 * Tests swap in a fake with setPriceSourceForTests.
 */
export interface SpotPrice {
  usd: number;
  ngn: number;
  usdChange24h: number | null;
  ngnChange24h: number | null;
}

export interface PriceSource {
  /** USD and NGN prices of all four coins, with their 24-hour change in percent. */
  spot(): Promise<Record<WalletAssetKey, SpotPrice>>;
  /** [time in ms, USD price] pairs, oldest first. */
  chart(asset: WalletAssetKey, days: number): Promise<[number, number][]>;
}

export class PriceSourceError extends Error {
  constructor() {
    super("The price service didn't answer.");
    this.name = "PriceSourceError";
  }
}

const TIMEOUT_MS = 8_000;

function endpoint(): { base: string; headers: Record<string, string> } | null {
  const key = process.env.COINGECKO_API_KEY?.trim();
  if (key) return { base: "https://api.coingecko.com/api/v3", headers: { accept: "application/json", "x-cg-demo-api-key": key } };
  if (process.env.NODE_ENV === "production") return null;
  return { base: "https://api.coingecko.com/api/v3", headers: { accept: "application/json" } };
}

async function get(path: string): Promise<unknown> {
  const ep = endpoint();
  if (!ep) throw new PriceSourceError();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${ep.base}${path}`, { headers: ep.headers, signal: controller.signal, cache: "no-store" });
    if (!res.ok) throw new PriceSourceError();
    return await res.json();
  } catch {
    throw new PriceSourceError();
  } finally {
    clearTimeout(timer);
  }
}

const positive = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
const change = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** CoinGecko's /simple/price answer, checked (pure; tested on its own). */
export function parseSpot(body: unknown): Record<WalletAssetKey, SpotPrice> {
  const rows = (body ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const out = {} as Record<WalletAssetKey, SpotPrice>;
  for (const asset of WALLET_ASSET_KEYS) {
    const row = rows[COINGECKO_IDS[asset]];
    if (!row || !positive(row.usd) || !positive(row.ngn)) throw new PriceSourceError();
    out[asset] = { usd: row.usd, ngn: row.ngn, usdChange24h: change(row.usd_24h_change), ngnChange24h: change(row.ngn_24h_change) };
  }
  return out;
}

/** CoinGecko's /market_chart answer, checked: [ms, price] pairs with a positive price, oldest first. */
export function parseChart(body: unknown): [number, number][] {
  const prices = (body as { prices?: unknown } | null)?.prices;
  if (!Array.isArray(prices)) throw new PriceSourceError();
  const points = prices
    .filter((p): p is [number, number] => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && positive(p[1]))
    .map(([t, v]) => [t, v] as [number, number])
    .sort((a, b) => a[0] - b[0]);
  if (points.length < 2) throw new PriceSourceError();
  return points;
}

function coinGecko(): PriceSource {
  return {
    async spot() {
      const ids = WALLET_ASSET_KEYS.map((k) => COINGECKO_IDS[k]).join(",");
      return parseSpot(await get(`/simple/price?ids=${ids}&vs_currencies=usd,ngn&include_24hr_change=true`));
    },
    async chart(asset, days) {
      return parseChart(await get(`/coins/${COINGECKO_IDS[asset]}/market_chart?vs_currency=usd&days=${days}`));
    },
  };
}

let source: PriceSource | null = null;

export function priceSource(): PriceSource {
  source ??= coinGecko();
  return source;
}

/** Tests only. Pass null to go back to CoinGecko. */
export function setPriceSourceForTests(fake: PriceSource | null) {
  source = fake;
}
