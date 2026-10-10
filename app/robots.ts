import type { MetadataRoute } from "next";

// Only the sign-in page is public. Everything else needs an account (and
// invite links are private), so crawlers are kept out. No sitemap: there
// are no other public pages to list.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/login", disallow: "/" },
  };
}
