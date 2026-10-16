import { formatUnits, parseUnits } from "viem";

/**
 * Phase I-3: amounts. BigInt only, never floating point.
 *
 * From Beryva (packages/web3/src/wallet/transfer.ts parseAssetAmount, and
 * viem's formatUnits it re-exported). Changed: returns a result instead of
 * throwing, and formatAmount was added for balances on screen.
 */

export type ParsedAmount = { ok: true; amount: bigint } | { ok: false; message: string };

/** "1.5" to base units for `decimals`. Only a plain positive decimal with at most `decimals` places. */
export function parseAssetAmount(raw: string, decimals: number): ParsedAmount {
  const value = raw.trim();
  const pattern = new RegExp("^\\d+(\\.\\d{1," + decimals + "})?$");
  if (!pattern.test(value)) return { ok: false, message: `Enter an amount like 1.5, with at most ${decimals} decimal places.` };
  const amount = parseUnits(value, decimals);
  if (amount <= 0n) return { ok: false, message: "The amount must be more than 0." };
  return { ok: true, amount };
}

/**
 * Base units to a short display string, rounded down (never shows more
 * than the wallet has): 1234567n, 6 decimals → "1.234567"; trailing zeros
 * dropped; at most `maxFraction` decimal places; "<0.000001" for dust.
 */
export function formatAmount(amount: bigint, decimals: number, maxFraction = 6): string {
  if (amount === 0n) return "0";
  const negative = amount < 0n;
  const abs = negative ? -amount : amount;
  const places = Math.min(maxFraction, decimals);
  const step = 10n ** BigInt(decimals - places);
  const rounded = (abs / step) * step;
  if (rounded === 0n) return `${negative ? "-" : ""}<${formatUnits(1n * step, decimals)}`;
  const [whole = "0", fraction = ""] = formatUnits(rounded, decimals).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const trimmed = fraction.replace(/0+$/, "");
  return `${negative ? "-" : ""}${grouped}${trimmed ? `.${trimmed}` : ""}`;
}
