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

module.exports = nextConfig;
