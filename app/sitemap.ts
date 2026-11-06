import type { MetadataRoute } from "next";
import { APP_BRAND } from "@/lib/brand";

/** Phase S-1: BitKorra's two public pages. Beryl has none to list (see app/robots.ts). */
export default function sitemap(): MetadataRoute.Sitemap {
  const base = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
  if (APP_BRAND !== "bitkorra" || !base) return [];
  return [
    { url: `${base}/`, changeFrequency: "weekly", priority: 1 },
    { url: `${base}/login`, changeFrequency: "monthly", priority: 0.5 },
    // Phase DOCS
    ...["/privacy", "/terms", "/risk"].map((p) => ({ url: `${base}${p}`, changeFrequency: "monthly" as const, priority: 0.3 })),
  ];
}
