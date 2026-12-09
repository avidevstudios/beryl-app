import type { MetadataRoute } from "next";
import { BRAND } from "@/lib/brand";

/** Phase D-1: app icons for "Add to home screen". Phase S-1: per brand (the files are in public/brand/<brand>). */
export default function manifest(): MetadataRoute.Manifest {
  const icons = `/brand/${BRAND.key}`;
  return {
    name: BRAND.name,
    short_name: BRAND.name,
    description: BRAND.description,
    start_url: BRAND.homePath,
    display: "standalone",
    background_color: "#001020",
    theme_color: "#001020",
    icons: [
      { src: `${icons}/icon-192.png`, sizes: "192x192", type: "image/png", purpose: "any" },
      { src: `${icons}/icon-512.png`, sizes: "512x512", type: "image/png", purpose: "any" },
      { src: `${icons}/icon-maskable-512.png`, sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
