import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseEther, parseUnits } from "viem";
import { BeryvaPriceCache } from "@/models/beryva/BeryvaPriceCache";
import { parseChart, parseSpot, PriceSourceError, setPriceSourceForTests, type PriceSource, type SpotPrice } from "@/server/beryva/prices/coingecko";
import { getChart, getPrices, thin } from "@/server/beryva/prices/prices.service";
import { rateLimiter } from "@/server/lib/rate-limit";
import { buildPortfolio, formatMoney, formatMoneyChange, formatPercent, holdingValue, valueDayAgo } from "@/lib/beryva/portfolio";
import { COINGECKO_BUDGET, SPOT_CACHE_SECONDS } from "@/lib/beryva/price-config";
import { makeUser } from "@/tests/helpers/beryva-browser";

// Phase I-6: prices from the server (CoinGecko), cached for every instance,
// within the free plan's budget, with the last prices shown when the API
// doesn't answer; and the portfolio maths.

const SPOT: Record<"ETH" | "USDC" | "SOL" | "BTC", SpotPrice> = {
  ETH: { usd: 2500, ngn: 3_875_000, usdChange24h: 2, ngnChange24h: 2.1 },
  USDC: { usd: 1, ngn: 1550, usdChange24h: 0, ngnChange24h: 0.1 },
  SOL: { usd: 150, ngn: 232_500, usdChange24h: -4, ngnChange24h: -3.9 },
  BTC: { usd: 60_000, ngn: 93_000_000, usdChange24h: 1, ngnChange24h: 1.1 },
};

function fakeSource(): PriceSource & { spotCalls: number; chartCalls: number; fail: boolean } {
  const s = {
    spotCalls: 0,
    chartCalls: 0,
    fail: false,
    async spot() {
      s.spotCalls++;
      if (s.fail) throw new PriceSourceError();
      return SPOT;
    },
    async chart() {
      s.chartCalls++;
      if (s.fail) throw new PriceSourceError();
      return Array.from({ length: 400 }, (_, i) => [i * 1000, 2000 + i] as [number, number]);
    },
  };
  return s;
}

let source: ReturnType<typeof fakeSource>;
let userId: string;

beforeEach(async () => {
  source = fakeSource();
  setPriceSourceForTests(source);
  await BeryvaPriceCache.deleteMany({});
  userId = (await makeUser())._id.toString();
});

afterEach(() => {
  setPriceSourceForTests(null);
  vi.restoreAllMocks();
});

describe("CoinGecko answers", () => {
  it("are checked: all four coins with a positive USD and NGN price", () => {
    const body = {
      ethereum: { usd: 2500, ngn: 3_875_000, usd_24h_change: 1.5, ngn_24h_change: 1.6 },
      "usd-coin": { usd: 1, ngn: 1550 },
      solana: { usd: 150, ngn: 232_500, usd_24h_change: "x" },
      bitcoin: { usd: 60_000, ngn: 93_000_000 },
    };
    expect(parseSpot(body).ETH).toEqual({ usd: 2500, ngn: 3_875_000, usdChange24h: 1.5, ngnChange24h: 1.6 });
    expect(parseSpot(body).SOL.usdChange24h).toBeNull();
    expect(() => parseSpot({ ...body, bitcoin: { usd: -1, ngn: 5 } })).toThrow(PriceSourceError);
    expect(() => parseSpot({ ethereum: body.ethereum })).toThrow(PriceSourceError);
    expect(() => parseSpot(null)).toThrow(PriceSourceError);
  });

  it("charts keep only good points, oldest first", () => {
    expect(parseChart({ prices: [[3, 30], [1, 10], [2, -5], ["x", 1], [4, 40]] })).toEqual([
      [1, 10],
      [3, 30],
      [4, 40],
    ]);
    expect(() => parseChart({ prices: [[1, 1]] })).toThrow(PriceSourceError);
    expect(() => parseChart({})).toThrow(PriceSourceError);
  });

  it("thinning keeps the first and last point", () => {
    const points = Array.from({ length: 1000 }, (_, i) => [i, i] as [number, number]);
    const t = thin(points, 100);
    expect(t).toHaveLength(100);
    expect(t[0]).toEqual([0, 0]);
    expect(t[99]).toEqual([999, 999]);
  });
});

describe("the price service", () => {
  it("caches spot prices for every request until they're old, and gives the naira rate", async () => {
    const a = await getPrices(userId);
    const b = await getPrices(userId);
    if (!a.ok || !b.ok) throw new Error("prices refused");
    expect(source.spotCalls).toBe(1);
    expect(a.prices.usdToNgn).toBe(1550);
    expect(a.prices.prices.find((p) => p.asset === "SOL")).toEqual({ asset: "SOL", usd: 150, ngn: 232_500, change24h: { usd: -4, ngn: -3.9 } });
    expect(a.prices).toMatchObject({ source: "CoinGecko", stale: false });
    await BeryvaPriceCache.updateOne({ key: "spot" }, { $set: { fetchedAt: new Date(Date.now() - (SPOT_CACHE_SECONDS + 1) * 1000) } });
    await getPrices(userId);
    expect(source.spotCalls).toBe(2);
  });

  it("shows the last prices (marked stale) when the API fails or the budget is used up; none at all is 'unavailable'", async () => {
    expect(await getPrices(userId)).toMatchObject({ ok: true });
    await BeryvaPriceCache.updateOne({ key: "spot" }, { $set: { fetchedAt: new Date(Date.now() - 3600_000) } });
    source.fail = true;
    expect(await getPrices(userId)).toMatchObject({ ok: true, prices: { stale: true } });
    source.fail = false;
    vi.spyOn(rateLimiter, "consume").mockImplementation(async (k, limit, windowSeconds) => {
      if (k === "beryva-coingecko") {
        expect([limit, windowSeconds]).toEqual([COINGECKO_BUDGET.limit, COINGECKO_BUDGET.windowSeconds]);
        return { allowed: false, remaining: 0, resetAt: new Date() };
      }
      return { allowed: true, remaining: 1, resetAt: new Date() };
    });
    const calls = source.spotCalls;
    expect(await getPrices(userId)).toMatchObject({ ok: true, prices: { stale: true } });
    expect(source.spotCalls).toBe(calls);
    await BeryvaPriceCache.deleteMany({});
    expect(await getPrices(userId)).toMatchObject({ ok: false, reason: "unavailable" });
  });

  it("charts are cached per coin and range, and thinned", async () => {
    const a = await getChart(userId, "ETH", "7d");
    await getChart(userId, "ETH", "7d");
    await getChart(userId, "BTC", "7d");
    if (!a.ok) throw new Error("chart refused");
    expect(source.chartCalls).toBe(2);
    expect(a.chart.points.length).toBeLessThanOrEqual(180);
    expect(a.chart.points[0]).toEqual([0, 2000]);
  });

  it("is rate limited per user", async () => {
    vi.spyOn(rateLimiter, "consume").mockResolvedValue({ allowed: false, remaining: 0, resetAt: new Date() });
    expect(await getPrices(userId)).toMatchObject({ ok: false, reason: "rate_limited" });
  });
});

describe("portfolio maths", () => {
  it("values each holding exactly (integers, rounded down), for display only", () => {
    expect(holdingValue(parseEther("1.5"), 18, 2500)).toBe(3750);
    expect(holdingValue(parseUnits("12.345678", 6), 6, 1)).toBe(12.345678);
    expect(holdingValue(1n, 18, 2500)).toBe(0);
    expect(holdingValue(0n, 18, 2500)).toBe(0);
    expect(holdingValue(10n ** 8n, 8, 60_000.123456789)).toBe(60_000.123456);
  });

  it("adds up the total and its 24-hour change, and leaves out what it can't read", () => {
    const p = buildPortfolio(
      [
        { asset: "ETH", amount: parseEther("1").toString(), decimals: 18 },
        { asset: "SOL", amount: parseUnits("10", 9).toString(), decimals: 9 },
        { asset: "BTC", amount: null, decimals: 8 },
      ],
      [
        { asset: "ETH", price: 2500, change24h: 25 },
        { asset: "SOL", price: 150, change24h: -25 },
        { asset: "BTC", price: 60_000, change24h: 1 },
      ]
    );
    expect(p.total).toBe(4000);
    // ETH was 2,000 a day ago (+500), SOL 2,000 (-500): no change overall.
    expect(p.rows.find((r) => r.asset === "ETH")!.change).toBeCloseTo(500, 9);
    expect(p.rows.find((r) => r.asset === "SOL")!.change).toBeCloseTo(-500, 9);
    expect(p.change).toBeCloseTo(0, 9);
    expect(p.changePercent).toBeCloseTo(0, 9);
    expect(p.missing).toEqual(["BTC"]);
    expect(valueDayAgo(110, 10)).toBeCloseTo(100, 9);
  });

  it("a coin without a 24-hour change leaves the total's change unknown", () => {
    const p = buildPortfolio([{ asset: "ETH", amount: parseEther("1").toString(), decimals: 18 }], [{ asset: "ETH", price: 2500, change24h: null }]);
    expect(p).toMatchObject({ total: 2500, change: null, changePercent: null });
  });

  it("formats money and changes with their sign (never colour alone)", () => {
    expect(formatMoney(1234.5, "usd")).toBe("$1,234.50");
    expect(formatMoney(3_875_000, "ngn")).toBe("₦3,875,000.00");
    expect(formatMoney(0.004, "usd")).toBe("under $0.01");
    expect(formatMoney(0, "ngn")).toBe("₦0.00");
    expect(formatPercent(1.234)).toBe("+1.23%");
    expect(formatPercent(-0.456)).toBe("-0.46%");
    expect(formatPercent(0)).toBe("0.00%");
    expect(formatMoneyChange(-4000, "ngn")).toBe("-₦4,000.00");
    expect(formatMoneyChange(12.3, "usd")).toBe("+$12.30");
  });
});
