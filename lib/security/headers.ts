import { allowedOrigins, CLOUDINARY_DELIVERY_ORIGIN } from "@/lib/security/allowed-origins";
import { APP_BRAND, type AppBrand } from "@/lib/brand";

/**
 * Phase I-2 — security headers for every response (set in middleware.ts).
 * Kept free of Node-only APIs: middleware runs on the edge runtime.
 */

/** Request header that carries the per-request nonce to Server Components (app/layout.tsx). */
export const NONCE_HEADER = "x-nonce";

/** A fresh, unguessable nonce: 16 random bytes, base64. */
export function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

export interface CspOptions {
  nonce: string;
  isDev: boolean;
  supabaseUrl?: string;
  /** Phase S-1: which app this is (defaults to the build's brand). */
  brand?: AppBrand;
  /** Phase I-4: a Beryva key page (/wallet/keys/…). */
  keyPage?: boolean;
  /** Phase A-1: the admin console (/admin and /api/admin). */
  adminPage?: boolean;
}

/** Phase I-4: the pages where the wallet's keys are handled (docs/beryva-key-design.md section 9). */
export function isKeyPagePath(pathname: string): boolean {
  return pathname === "/wallet/keys" || pathname.startsWith("/wallet/keys/");
}

/** Phase A-1: the admin console's pages and API, kept apart so they can move to their own subdomain. */
export function isAdminPath(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/") || pathname === "/api/admin" || pathname.startsWith("/api/admin/");
}

/**
 * Phase A-1: the admin console's policy. Like the key pages: only Beryl's
 * own scripts (nonce), no third-party script, nothing fetched from outside
 * (connect-src 'self': no Supabase, no direct uploads; evidence goes
 * through Beryl), no frames, Trusted Types in production. The one outside
 * origin is Cloudinary delivery, for images and videos only: moderators
 * have to see what was reported.
 */
function buildAdminCsp(nonce: string, isDev: boolean): string {
  const directives: [string, string[]][] = [
    ["default-src", ["'self'"]],
    ["script-src", ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(isDev ? ["'unsafe-eval'"] : [])]],
    ["style-src", ["'self'", "'unsafe-inline'"]],
    ["img-src", ["'self'", CLOUDINARY_DELIVERY_ORIGIN]],
    ["media-src", [CLOUDINARY_DELIVERY_ORIGIN]],
    ["font-src", ["'self'"]],
    ["connect-src", ["'self'"]],
    ["worker-src", ["'none'"]],
    ["frame-src", ["'none'"]],
    ["object-src", ["'none'"]],
    ["base-uri", ["'none'"]],
    ["form-action", ["'self'"]],
    ["frame-ancestors", ["'none'"]],
  ];
  const policy = directives.map(([name, values]) => `${name} ${values.join(" ")}`);
  if (!isDev) policy.push("require-trusted-types-for 'script'", "trusted-types nextjs nextjs#bundler default", "upgrade-insecure-requests");
  return policy.join("; ");
}

/**
 * Phase I-4: the stricter policy for Beryva key pages. Only Beryl's own
 * scripts (nonce), no outside origin at all (no Supabase, Cloudinary or
 * WalletConnect), the key worker from Beryl's own files, and in production
 * Trusted Types: only Next's own policies and Beryva's "default" policy
 * (which accepts nothing but Beryl's built scripts) may create script URLs.
 * Dev keeps 'unsafe-eval' for React Refresh and skips Trusted Types, which
 * the dev overlay doesn't support.
 */
function buildKeyPageCsp(nonce: string, isDev: boolean): string {
  const directives: [string, string[]][] = [
    ["default-src", ["'self'"]],
    ["script-src", ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(isDev ? ["'unsafe-eval'"] : [])]],
    ["style-src", ["'self'", "'unsafe-inline'"]],
    ["img-src", ["'self'"]],
    ["media-src", ["'none'"]],
    ["font-src", ["'self'"]],
    ["connect-src", ["'self'"]],
    ["worker-src", ["'self'"]],
    ["frame-src", ["'none'"]],
    ["object-src", ["'none'"]],
    ["base-uri", ["'none'"]],
    ["form-action", ["'self'"]],
    ["frame-ancestors", ["'none'"]],
  ];
  const policy = directives.map(([name, values]) => `${name} ${values.join(" ")}`);
  if (!isDev) policy.push("require-trusted-types-for 'script'", "trusted-types nextjs nextjs#bundler default", "upgrade-insecure-requests");
  return policy.join("; ");
}

export function buildCsp({ nonce, isDev, supabaseUrl, brand = APP_BRAND, keyPage, adminPage }: CspOptions): string {
  if (keyPage) return buildKeyPageCsp(nonce, isDev);
  if (adminPage) return buildAdminCsp(nonce, isDev);
  const origins = allowedOrigins(supabaseUrl, undefined, brand);
  const directives: [string, string[]][] = [
    ["default-src", ["'self'"]],
    // Next's own scripts carry the nonce; 'strict-dynamic' lets them load their chunks.
    // 'unsafe-eval' is only for dev (React Refresh / webpack eval source maps), never production.
    ["script-src", ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(isDev ? ["'unsafe-eval'"] : [])]],
    // Inline styles stay allowed: React renders `style={...}` attributes and Radix injects <style> tags.
    ["style-src", ["'self'", "'unsafe-inline'"]],
    ["img-src", ["'self'", ...origins.img]],
    ["media-src", ["'self'", ...origins.media]],
    ["font-src", ["'self'", ...origins.font]],
    ["connect-src", ["'self'", ...origins.connect]],
    ["frame-src", ["'none'"]],
    ["object-src", ["'none'"]],
    ["base-uri", ["'self'"]],
    ["form-action", ["'self'"]],
    ["frame-ancestors", ["'none'"]],
  ];
  const policy = directives.map(([name, values]) => `${name} ${values.join(" ")}`);
  if (!isDev) policy.push("upgrade-insecure-requests");
  return policy.join("; ");
}

/**
 * Browser features, per app (Phase S-1). Beryl: camera and microphone for
 * calls (this origin only). BitKorra: passkeys for the BitKorra lock and the
 * admin step-up (Phase I-4, A-1), this origin only, and no camera or
 * microphone. Both: clipboard writes (copy link, copy address), autoplay,
 * fullscreen and picture-in-picture. Everything else is off.
 */
export function permissionsPolicy(brand: AppBrand = APP_BRAND): string {
  const social = brand === "beryl";
  return [
    social ? "camera=(self)" : "camera=()",
    social ? "microphone=(self)" : "microphone=()",
    "clipboard-write=(self)",
    "autoplay=(self)",
    "fullscreen=(self)",
    "picture-in-picture=(self)",
    "display-capture=()",
    "geolocation=()",
    "payment=()",
    "usb=()",
    "serial=()",
    "hid=()",
    "bluetooth=()",
    "midi=()",
    "accelerometer=()",
    "gyroscope=()",
    "magnetometer=()",
    "screen-wake-lock=()",
    "xr-spatial-tracking=()",
    // Phase I-4: passkeys for the lock, this origin only (no cross-origin frames). Only BitKorra holds keys.
    social ? "publickey-credentials-get=()" : "publickey-credentials-get=(self)",
    social ? "publickey-credentials-create=()" : "publickey-credentials-create=(self)",
    "browsing-topics=()",
  ].join(", ");
}

/** This build's policy. */
export const PERMISSIONS_POLICY = permissionsPolicy();

/** HSTS: two years, all subdomains. Production only (dev runs on plain http://localhost). */
export const HSTS_VALUE = "max-age=63072000; includeSubDomains";

export function securityHeaders({ nonce, isDev, supabaseUrl, brand = APP_BRAND, keyPage, adminPage }: CspOptions): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Security-Policy": buildCsp({ nonce, isDev, supabaseUrl, brand, keyPage, adminPage }),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": permissionsPolicy(brand),
    // Phase S-1: frame-ancestors 'none' is in every CSP; this covers older browsers too.
    "X-Frame-Options": "DENY",
    "Cross-Origin-Opener-Policy": "same-origin",
  };
  if (!isDev) headers["Strict-Transport-Security"] = HSTS_VALUE;
  // Phase A-1: the console is never indexed, never cached by shared caches, and sends no referrer out.
  if (adminPage) {
    headers["X-Robots-Tag"] = "noindex, nofollow, noarchive";
    headers["Cache-Control"] = "private, no-store";
    headers["Referrer-Policy"] = "no-referrer";
  }
  return headers;
}
