import { allowedOrigins } from "@/lib/security/allowed-origins";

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
}

export function buildCsp({ nonce, isDev, supabaseUrl }: CspOptions): string {
  const origins = allowedOrigins(supabaseUrl);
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
 * Browser features: camera and microphone for calls (this origin only);
 * clipboard writes (copy link / copy message); autoplay, fullscreen and
 * picture-in-picture for the native video players. Everything else is off.
 */
export const PERMISSIONS_POLICY = [
  "camera=(self)",
  "microphone=(self)",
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
  "publickey-credentials-get=()",
  "browsing-topics=()",
].join(", ");

/** HSTS: two years, all subdomains. Production only (dev runs on plain http://localhost). */
export const HSTS_VALUE = "max-age=63072000; includeSubDomains";

export function securityHeaders({ nonce, isDev, supabaseUrl }: CspOptions): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Security-Policy": buildCsp({ nonce, isDev, supabaseUrl }),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": PERMISSIONS_POLICY,
    "Cross-Origin-Opener-Policy": "same-origin",
  };
  if (!isDev) headers["Strict-Transport-Security"] = HSTS_VALUE;
  return headers;
}
