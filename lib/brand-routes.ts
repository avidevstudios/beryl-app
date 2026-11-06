import type { AppBrand } from "@/lib/brand";

/**
 * Phase S-1: which paths each brand serves. middleware.ts asks this for
 * every request; anything a brand doesn't serve is sent to the other app
 * (pages, when its URL is set) or answered 404 (APIs, and pages otherwise).
 *
 * BitKorra serves an allowlist: the landing page, sign-in, the money area,
 * the settings that aren't social, notifications, the admin console, and
 * the money, auth and account APIs. Nothing of Beryl's social app.
 *
 * Beryl serves everything except the money area and the admin console:
 * its /wallet is a read-only "Powered by BitKorra" screen, every other
 * /wallet page (the key pages included) moves to BitKorra, and of the money
 * APIs it keeps only the few read-only ones its chats and posts need.
 *
 * Kept free of Node-only APIs: middleware runs on the edge runtime.
 */

export type RouteDecision = { action: "serve" } | { action: "other-app" } | { action: "not-found" };

const SERVE: RouteDecision = { action: "serve" };
const OTHER: RouteDecision = { action: "other-app" };
const NOT_FOUND: RouteDecision = { action: "not-found" };

const under = (pathname: string, prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);

/** Static files and Next's metadata routes (icons, manifest, robots, share images). Every brand serves them. */
function isAssetPath(pathname: string): boolean {
  if (pathname.startsWith("/_next/")) return true;
  // Anything with a file extension in its last segment (public/ files, favicon.ico, robots.txt).
  if (/\/[^/]+\.[a-z0-9]{2,8}$/i.test(pathname)) return true;
  return ["/icon", "/apple-icon", "/opengraph-image", "/twitter-image", "/manifest.webmanifest"].some((p) => under(pathname, p));
}

/** Shared by both brands: health checks, the scheduled jobs and the error-tracking tunnel. */
function isPlatformPath(pathname: string): boolean {
  return under(pathname, "/api/health") || under(pathname, "/api/cron") || under(pathname, "/monitoring");
}

// Phase DOCS: the Privacy Policy, Terms of Service and Risk notice are on both apps.
const BITKORRA_PAGES_EXACT = ["/", "/login", "/settings", "/notifications", "/privacy", "/terms", "/risk"];
const BITKORRA_PAGE_PREFIXES = [
  "/wallet",
  "/admin",
  "/settings/profile",
  "/settings/sign-in",
  "/settings/devices",
  "/settings/notifications",
  "/settings/appearance",
];
const BITKORRA_API_PREFIXES = [
  "/api/auth",
  "/api/beryva",
  "/api/admin",
  "/api/notifications",
  "/api/settings/sign-in",
  "/api/settings/sessions",
  "/api/settings/notifications",
  // Settings → Profile: name, bio and the profile photo (a signed direct upload).
  "/api/profile",
  "/api/uploads",
  // The bell's live count and the revoked-session check.
  "/api/realtime",
  "/api/presence",
  // Phase DEMO: "Try the demo", and links between the two apps (a demo account takes its session along).
  "/api/demo",
  "/api/handoff",
];

function bitkorraDecision(pathname: string): RouteDecision {
  if (pathname.startsWith("/api/")) {
    // Phone verification is part of Beryl's onboarding, not BitKorra's.
    if (under(pathname, "/api/profile/phone")) return NOT_FOUND;
    return BITKORRA_API_PREFIXES.some((p) => under(pathname, p)) ? SERVE : NOT_FOUND;
  }
  if (BITKORRA_PAGES_EXACT.includes(pathname)) return SERVE;
  if (BITKORRA_PAGE_PREFIXES.some((p) => under(pathname, p))) return SERVE;
  // Everything else is one of Beryl's pages (chats, status, calls, channels, profiles, invites…).
  return OTHER;
}

/**
 * The money APIs Beryl still answers: a payment bubble's status in a chat,
 * the "invite them to BitKorra" message and a paid post's media for people
 * who unlocked it. None of them can move money.
 */
const BERYL_MONEY_API_KEEP: RegExp[] = [
  /^\/api\/beryva\/payments\/[^/]+$/,
  /^\/api\/beryva\/creator\/paid\/[^/]+\/media\/[^/]+$/,
];

function berylDecision(pathname: string): RouteDecision {
  if (under(pathname, "/admin")) return OTHER;
  if (under(pathname, "/api/admin")) return NOT_FOUND;
  if (under(pathname, "/api/beryva")) return BERYL_MONEY_API_KEEP.some((re) => re.test(pathname)) ? SERVE : NOT_FOUND;
  // Beryl's own /wallet is the "Powered by BitKorra" screen; every page under it lives on BitKorra.
  if (pathname.startsWith("/wallet/")) return OTHER;
  return SERVE;
}

export function routeDecision(brand: AppBrand, pathname: string): RouteDecision {
  if (isAssetPath(pathname) || isPlatformPath(pathname)) return SERVE;
  return brand === "bitkorra" ? bitkorraDecision(pathname) : berylDecision(pathname);
}
