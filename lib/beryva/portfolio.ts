import type { Currency } from "@/lib/beryva/price-config";

/**
 * Phase I-6: portfolio maths, shared by the wallet home and the asset
 * pages (pure, so it's tested on its own).
 *
 * A value is the balance (exact base units) times the coin's mainnet price,
 * for display only: test coins have no real value. The multiplication is
 * done in integers (the price to 6 decimal places, rounded down), so a
 * value is never more than the balance times the price.
 *
 * The 24-hour change of a value comes from the price change: the price a
 * day ago is price / (1 + change / 100), and the balance is taken as it is
 * now (the change shows what the price did to what you hold).
 */
export interface Holding {
  asset: string;
  /** Base units as a decimal string, or null when the balance couldn't be read. */
  amount: string | null;
  decimals: number;
}

export interface AssetPrice {
  asset: string;
  /** Price in the chosen currency. */
  price: number;
  /** Percent over 24 hours, or null when unknown. */
  change24h: number | null;
}

export interface PortfolioRow {
  asset: string;
  /** Null when the balance or the price is missing. */
  value: number | null;
  /** How much the value moved in 24 hours, in the currency. */
  change: number | null;
}

export interface Portfolio {
  total: number;
  /** The total's move over 24 hours, and as a percent of its value a day ago. */
  change: number | null;
  changePercent: number | null;
  rows: PortfolioRow[];
  /** Assets left out of the total (balance or price missing). */
  missing: string[];
}

const MICRO = 1_000_000n;

/** balance × price, in the currency, rounded down to 6 decimal places. */
export function holdingValue(amount: bigint, decimals: number, price: number): number {
  if (amount <= 0n || !(price > 0)) return 0;
  const priceMicro = BigInt(Math.floor(price * 1_000_000));
  const valueMicro = (amount * priceMicro) / 10n ** BigInt(decimals);
  return Number(valueMicro / MICRO) + Number(valueMicro % MICRO) / 1_000_000;
}

/** The value a day ago, from today's value and the price's change in percent. */
export function valueDayAgo(value: number, change24h: number): number {
  return value / (1 + change24h / 100);
}

export function buildPortfolio(holdings: Holding[], prices: AssetPrice[]): Portfolio {
  let total = 0;
  let before = 0;
  let changeKnown = true;
  const missing: string[] = [];
  const rows: PortfolioRow[] = holdings.map((h) => {
    const p = prices.find((x) => x.asset === h.asset);
    if (h.amount === null || !p) {
      missing.push(h.asset);
      return { asset: h.asset, value: null, change: null };
    }
    const value = holdingValue(BigInt(h.amount), h.decimals, p.price);
    total += value;
    if (p.change24h === null || p.change24h <= -100) {
      changeKnown = false;
      return { asset: h.asset, value, change: null };
    }
    const dayAgo = valueDayAgo(value, p.change24h);
    before += dayAgo;
    return { asset: h.asset, value, change: value - dayAgo };
  });
  const hasRows = rows.some((r) => r.value !== null);
  const change = hasRows && changeKnown ? total - before : null;
  return {
    total,
    change,
    changePercent: change !== null && before > 0 ? (change / before) * 100 : null,
    rows,
    missing,
  };
}

const SYMBOL: Record<Currency, string> = { usd: "$", ngn: "₦" };

/** "$1,234.56", "₦1,850,000.00"; under one cent (but above zero) is "under $0.01". */
export function formatMoney(value: number, currency: Currency): string {
  const symbol = SYMBOL[currency];
  if (value > 0 && value < 0.01) return `under ${symbol}0.01`;
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  return `${sign}${symbol}${abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** "+1.23%" or "-0.45%" (the sign carries the direction, not the colour). */
export function formatPercent(pct: number): string {
  const rounded = Math.round(pct * 100) / 100;
  return `${rounded > 0 ? "+" : rounded < 0 ? "-" : ""}${Math.abs(rounded).toFixed(2)}%`;
}

/** A change in money, with its sign: "+$12.30", "-₦4,000.00". */
export function formatMoneyChange(value: number, currency: Currency): string {
  const rounded = Math.round(value * 100) / 100;
  if (rounded === 0) return formatMoney(0, currency);
  return `${rounded > 0 ? "+" : "-"}${formatMoney(Math.abs(rounded), currency)}`;
}
