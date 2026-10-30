const { PHASE_DEVELOPMENT_SERVER } = require("next/constants");
const { withSentryConfig } = require("@sentry/nextjs");

/** Phase S-1: which app this build is (lib/brand.ts reads the same variable). */
const BRAND = process.env.NEXT_PUBLIC_APP_BRAND?.trim().toLowerCase() === "bitkorra" ? "bitkorra" : "beryl";

/** `npm run dev:phone` (scripts/dev-phone.mjs) sets this to its Cloudflare quick tunnel host. */
const TUNNEL_HOST = /^[a-z0-9-]+\.trycloudflare\.com$/;

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Phase I-2 — no X-Powered-By header. The other security headers and the CSP are set in middleware.ts.
  poweredByHeader: false,
  // middleware.ts skips Next's static files and image optimizer (no page, no CSP needed); they still get nosniff.
  async headers() {
    const nosniff = [{ key: "X-Content-Type-Options", value: "nosniff" }];
    return [
      { source: "/_next/static/:path*", headers: nosniff },
      { source: "/_next/image", headers: nosniff },
    ];
  },
  // Phase S-1: each brand's icons are in public/brand/<brand>; browsers still ask for /favicon.ico.
  async rewrites() {
    return [{ source: "/favicon.ico", destination: `/brand/${BRAND}/favicon.ico` }];
  },
  images: {
    remotePatterns: [
      // Cloudinary — where avatars, covers, and media will be served from
      // once Phase 7 (media uploads) is built.
      { protocol: "https", hostname: "res.cloudinary.com" },
    ],
  },
};

/**
 * Phase S-1: Sentry (owner decision 2026-10-30). Browser events go through
 * this app's /monitoring route, so the CSP needs no Sentry origin. Source
 * maps are uploaded only when SENTRY_AUTH_TOKEN is set (on Vercel), and the
 * SDK's own build telemetry is off.
 */
const sentryBuildOptions = {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: !process.env.CI,
  telemetry: false,
  tunnelRoute: "/monitoring",
  widenClientFileUpload: false,
  sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN, deleteSourcemapsAfterUpload: true },
  release: { create: Boolean(process.env.SENTRY_AUTH_TOKEN) },
};

module.exports = (phase) => {
  const tunnelHost = process.env.BERYL_DEV_TUNNEL_HOST;
  // Phone testing: the dev server only, and only that one tunnel host. Production builds never see this.
  const config =
    phase === PHASE_DEVELOPMENT_SERVER && tunnelHost && TUNNEL_HOST.test(tunnelHost) ? { ...nextConfig, allowedDevOrigins: [tunnelHost] } : nextConfig;
  return withSentryConfig(config, sentryBuildOptions);
};
