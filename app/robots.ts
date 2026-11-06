import type { MetadataRoute } from "next";
import { APP_BRAND } from "@/lib/brand";

/**
 * Beryl: only the sign-in page is public. Everything else needs an account
 * (and invite links are private), so crawlers are kept out. No sitemap.
 *
 * Phase S-1, BitKorra: the landing page and sign-in are public and listed in
 * the sitemap; the wallet, settings and the admin console are not.
 */
export default function robots(): MetadataRoute.Robots {
  if (APP_BRAND === "bitkorra") {
    const base = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
    return {
      rules: { userAgent: "*", allow: ["/$", "/login", "/privacy", "/terms", "/risk"], disallow: "/" },
      ...(base ? { sitemap: `${base}/sitemap.xml` } : {}),
    };
  }
  return {
    rules: { userAgent: "*", allow: ["/login", "/privacy", "/terms", "/risk"], disallow: "/" },
  };
}
