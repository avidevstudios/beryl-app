import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { headers } from "next/headers";
import { NONCE_HEADER } from "@/lib/security/headers";
import { Providers } from "@/app/providers";
import { bodyFont, displayFont } from "@/app/fonts";
import { themeInitScript } from "@/lib/theme";
import "./globals.css";

const description = "Chat one to one or in groups, make voice and video calls, share status updates and post short videos.";

// The favicon, app icons and share image are the files next to this layout
// (favicon.ico, icon.png, apple-icon.png, opengraph-image.png, twitter-image.png)
// and app/manifest.ts; Next adds their tags.
export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"),
  title: { default: "Beryl", template: "%s | Beryl" },
  description,
  applicationName: "Beryl",
  openGraph: { type: "website", siteName: "Beryl", title: "Beryl", description },
  twitter: { card: "summary_large_image", title: "Beryl", description },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#1C1C1E" },
    { media: "(prefers-color-scheme: light)", color: "#F6F4EF" },
  ],
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Phase I-2 — the per-request CSP nonce from middleware.ts. Reading it also
  // renders every page per request, which a nonce-based CSP requires.
  const nonce = (await headers()).get(NONCE_HEADER) ?? undefined;
  return (
    <html lang="en" className={`dark ${displayFont.variable} ${bodyFont.variable}`} suppressHydrationWarning>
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
