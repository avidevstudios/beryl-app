/**
 * Phase S-1: one codebase, two deployments. `NEXT_PUBLIC_APP_BRAND` picks the
 * brand at build time (it's inlined into the client bundle and middleware):
 *
 * - "beryl" (the default): the social app. Its Wallet tab hands off to BitKorra.
 * - "bitkorra": the money app (the area called Beryva inside the code), with
 *   sign-in, settings, notifications and the admin console.
 *
 * Kept free of Node-only APIs: middleware imports it on the edge runtime.
 */

export type AppBrand = "beryl" | "bitkorra";

export function brandFrom(value: string | undefined | null): AppBrand {
  return value?.trim().toLowerCase() === "bitkorra" ? "bitkorra" : "beryl";
}

export const APP_BRAND: AppBrand = brandFrom(process.env.NEXT_PUBLIC_APP_BRAND);

export interface BrandInfo {
  key: AppBrand;
  name: string;
  /** The letter on the logo tile. */
  mark: string;
  /** Where a signed-in person lands. */
  homePath: string;
  /** How the home link is read out ("BitKorra, go to your wallet"). */
  homeLabel: string;
  description: string;
  /** The ending shown after an on-chain name (one registry, two endings). */
  nameSuffix: ".beryl" | ".korra";
}

export const BRANDS: Record<AppBrand, BrandInfo> = {
  beryl: {
    key: "beryl",
    name: "Beryl",
    mark: "B",
    homePath: "/chat",
    homeLabel: "Beryl, go to chats",
    description: "Chat one to one or in groups, make voice and video calls, share status updates and post short videos.",
    nameSuffix: ".beryl",
  },
  bitkorra: {
    key: "bitkorra",
    name: "BitKorra",
    mark: "K",
    homePath: "/wallet",
    homeLabel: "BitKorra, go to your wallet",
    description:
      "BitKorra is like a bank app for crypto that you fully control. Keep your crypto, send it to anyone, swap coins, and buy or sell for naira directly with other people. Test networks only.",
    nameSuffix: ".korra",
  },
};

export const BRAND: BrandInfo = BRANDS[APP_BRAND];

export const isBitKorra = (brand: AppBrand = APP_BRAND) => brand === "bitkorra";

function originOf(value: string | undefined): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}

/** The BitKorra deployment's origin (`NEXT_PUBLIC_BITKORRA_URL`), or null when unset. */
export function bitkorraOrigin(): string | null {
  return originOf(process.env.NEXT_PUBLIC_BITKORRA_URL);
}

/** The Beryl deployment's origin (`NEXT_PUBLIC_BERYL_URL`), or null when unset. */
export function berylOrigin(): string | null {
  return originOf(process.env.NEXT_PUBLIC_BERYL_URL);
}

/**
 * A link to a path on BitKorra. On the BitKorra build it stays a same-site
 * path; on Beryl it's the BitKorra origin plus the path (or the path alone
 * when BitKorra's URL isn't set, which the Beryl middleware then answers).
 */
export function bitkorraHref(path: string, brand: AppBrand = APP_BRAND): string {
  if (brand === "bitkorra") return path;
  const origin = bitkorraOrigin();
  return origin ? `${origin}${path}` : path;
}

/** A link back to a path on Beryl, the same way round. */
export function berylHref(path: string, brand: AppBrand = APP_BRAND): string {
  if (brand === "beryl") return path;
  const origin = berylOrigin();
  return origin ? `${origin}${path}` : path;
}

/**
 * A "back to Beryl" link handed to BitKorra (`?back=`). Only Beryl's own
 * origin is accepted, so it can't become an open redirect.
 */
export function safeBerylBack(value: string | null | undefined): string | null {
  const origin = berylOrigin();
  if (!value || !origin) return null;
  try {
    const url = new URL(value);
    return url.origin === origin ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Phase DEMO: a link to the other app that goes through this app's
 * /api/handoff first. Real accounts are simply sent on; a demo account
 * arrives signed in as itself. Takes a path or a full URL of the other
 * app and keeps only its path and query.
 */
export function viaHandoff(href: string): string {
  let path = href;
  try {
    const url = new URL(href);
    path = `${url.pathname}${url.search}`;
  } catch {
    // Already a path.
  }
  return `/api/handoff?next=${encodeURIComponent(path)}`;
}
