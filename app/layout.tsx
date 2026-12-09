import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { headers } from "next/headers";
import { NONCE_HEADER } from "@/lib/security/headers";
import { Providers } from "@/app/providers";
import { bodyFont } from "@/app/fonts";
import { themeInitScript } from "@/lib/theme";
import { BRAND } from "@/lib/brand";
import "./globals.css";

const { name, description } = BRAND;
// Phase S-1: each brand's favicon, app icons and share image are in public/brand/<brand>
// (next.config.js points /favicon.ico there); app/manifest.ts lists the app icons.
const assets = `/brand/${BRAND.key}`;
const shareAlt =
  BRAND.key === "bitkorra"
    ? "BitKorra: a teal tile with a dark K next to the name bitkorra, on a navy background, and the words Test networks only."
    : "Beryl: a teal tile with a dark B next to the name beryl, on a navy background.";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"),
  title: { default: name, template: `%s | ${name}` },
  description,
  applicationName: name,
  icons: {
    icon: [
      { url: `${assets}/favicon.ico`, sizes: "48x48" },
      { url: `${assets}/icon-192.png`, sizes: "192x192", type: "image/png" },
      { url: `${assets}/icon-512.png`, sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: `${assets}/apple-icon.png`, sizes: "180x180", type: "image/png" }],
  },
  openGraph: {
    type: "website",
    siteName: name,
    title: name,
    description,
    images: [{ url: `${assets}/opengraph-image.png`, width: 1200, height: 630, alt: shareAlt }],
  },
  twitter: { card: "summary_large_image", title: name, description, images: [{ url: `${assets}/twitter-image.png`, alt: shareAlt }] },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  // Phase UI: one dark theme, the navy page colour.
  themeColor: "#001020",
  colorScheme: "dark",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Phase I-2 — the per-request CSP nonce from middleware.ts. Reading it also
  // renders every page per request, which a nonce-based CSP requires.
  const nonce = (await headers()).get(NONCE_HEADER) ?? undefined;
  return (
    <html lang="en" className={`dark ${bodyFont.variable}`} suppressHydrationWarning>
      <head>
        {/* Browsers hide a script's nonce after parsing (it reads as ""), so React would report a false mismatch. */}
        <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-screen bg-bg font-sans text-text antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
