import { parseAssetAmount } from "@/lib/beryva/units";
import { AMOUNT_LIMITS, ASSET_DECIMALS, type CreatorAsset } from "@/lib/beryva/creator/config";

/**
 * Phase W-2: amounts on the tip and price screens. Base units are bigint
 * everywhere; this turns them into text (rounded down, never up) and reads
 * what people type, within the limits in config.ts.
 */
export function formatUnitsDown(amount: bigint, asset: CreatorAsset, maxDecimals = 6): string {
  const d = ASSET_DECIMALS[asset];
  const base = 10n ** BigInt(d);
  const whole = amount / base;
  let frac = (amount % base).toString().padStart(d, "0").slice(0, Math.min(d, maxDecimals)).replace(/0+$/, "");
  if (frac === "" && amount > 0n && whole === 0n) frac = (amount % base).toString().padStart(d, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
}

export function toBaseUnits(text: string, asset: CreatorAsset): bigint {
  const r = parseAssetAmount(text, ASSET_DECIMALS[asset]);
  if (!r.ok) throw new Error(r.message);
  return r.amount;
}

export type AmountCheck = { ok: true; amount: bigint } | { ok: false; message: string };

/** Reads a typed amount and checks it's within the tip or price limits for this asset. */
export function checkCreatorAmount(text: string, asset: CreatorAsset): AmountCheck {
  const r = parseAssetAmount(text.trim(), ASSET_DECIMALS[asset]);
  if (!r.ok) return { ok: false, message: r.message };
  const { min, max } = AMOUNT_LIMITS[asset];
  if (r.amount < toBaseUnits(min, asset)) return { ok: false, message: `The least is ${min} ${asset}.` };
  if (r.amount > toBaseUnits(max, asset)) return { ok: false, message: `The most is ${max} ${asset} on the test network.` };
  return { ok: true, amount: r.amount };
}
