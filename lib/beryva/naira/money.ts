import { KOBO_PER_NAIRA } from "@/lib/beryva/naira/config";

/**
 * Phase I-7: naira amounts. Stored and computed in kobo as whole numbers,
 * parsed from text without floating point, and shown rounded down.
 */

export type ParsedNaira = { ok: true; kobo: number } | { ok: false; message: string };

/** "1,500.50" or "1500.5" → 150050 kobo. At most two decimals, no negatives. */
export function parseNaira(input: string): ParsedNaira {
  const text = input.trim().replace(/^₦/, "").replace(/,/g, "");
  if (!/^\d+(\.\d{0,2})?$/.test(text)) return { ok: false, message: "Enter an amount in naira, like 1500 or 1500.50." };
  const [whole, frac = ""] = text.split(".");
  const kobo = Number(whole) * KOBO_PER_NAIRA + Number(frac.padEnd(2, "0"));
  if (!Number.isSafeInteger(kobo)) return { ok: false, message: "That amount is too large." };
  if (kobo <= 0) return { ok: false, message: "Enter an amount above zero." };
  return { ok: true, kobo };
}

/**
 * A provider's naira amount (a JSON number or a decimal string, such as
 * Monnify's 1500.5) → kobo. Read from its decimal text, never multiplied
 * as a float, so 0.07 can't become 6.999…
 */
export function providerAmountToKobo(value: number | string): number | null {
  const text = typeof value === "number" ? value.toFixed(2) : value.trim();
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const [whole, frac = ""] = text.split(".");
  if (frac.length > 2 && /[1-9]/.test(frac.slice(2))) return null;
  const kobo = Number(whole) * KOBO_PER_NAIRA + Number(frac.slice(0, 2).padEnd(2, "0"));
  return Number.isSafeInteger(kobo) ? kobo : null;
}

/** Kobo → the decimal naira text a provider API takes ("1500.50"). */
export function koboToProviderAmount(kobo: number): string {
  return `${Math.trunc(kobo / KOBO_PER_NAIRA)}.${String(Math.abs(kobo % KOBO_PER_NAIRA)).padStart(2, "0")}`;
}

/** 150050 → "₦1,500.50"; whole naira without decimals ("₦1,500"). Negative amounts get a real minus sign. */
export function formatNaira(kobo: number, opts: { symbol?: boolean; decimals?: "auto" | "always" } = {}): string {
  const sign = kobo < 0 ? "−" : "";
  const abs = Math.abs(kobo);
  const whole = Math.trunc(abs / KOBO_PER_NAIRA).toLocaleString("en-NG");
  const frac = abs % KOBO_PER_NAIRA;
  const showFrac = opts.decimals === "always" || frac !== 0;
  return `${sign}${opts.symbol === false ? "" : "₦"}${whole}${showFrac ? `.${String(frac).padStart(2, "0")}` : ""}`;
}

/** For PDFs and CSVs, whose fonts may not have "₦": "NGN 1,500.50". */
export function formatNairaPlain(kobo: number): string {
  return `NGN ${formatNaira(kobo, { symbol: false, decimals: "always" }).replace("−", "-")}`;
}
