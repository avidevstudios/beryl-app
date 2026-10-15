import type { MetadataRoute } from "next";

/** Phase D-1: app icons for "Add to home screen" (the files are in public/icons). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Beryl",
    short_name: "Beryl",
    description: "Chat one to one or in groups, make voice and video calls, share status updates and post short videos.",
    start_url: "/chat",
    display: "standalone",
    background_color: "#1C1C1E",
    theme_color: "#1C1C1E",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
