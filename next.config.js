const { PHASE_DEVELOPMENT_SERVER } = require("next/constants");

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
  images: {
    remotePatterns: [
      // Cloudinary — where avatars, covers, and media will be served from
      // once Phase 7 (media uploads) is built.
      { protocol: "https", hostname: "res.cloudinary.com" },
    ],
  },
};

module.exports = (phase) => {
  const tunnelHost = process.env.BERYL_DEV_TUNNEL_HOST;
  // Phone testing: the dev server only, and only that one tunnel host. Production builds never see this.
  if (phase === PHASE_DEVELOPMENT_SERVER && tunnelHost && TUNNEL_HOST.test(tunnelHost)) {
    return { ...nextConfig, allowedDevOrigins: [tunnelHost] };
  }
  return nextConfig;
};
