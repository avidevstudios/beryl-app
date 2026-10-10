import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Providers } from "@/app/providers";
import "./globals.css";

const description = "Private and group messaging, status, channels, and calls.";

// No share image yet: og:image / twitter:image wait for a real one from the owner.
export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"),
  title: { default: "Beryl", template: "%s | Beryl" },
  description,
  applicationName: "Beryl",
  openGraph: { type: "website", siteName: "Beryl", title: "Beryl", description },
  twitter: { card: "summary", title: "Beryl", description },
};

// Runs before React hydrates, reading the same localStorage key
// components/theme-provider.tsx uses, so the correct theme class is on
// <html> before first paint — no flash of the wrong theme.
const themeInitScript = `
(function () {
  try {
    var stored = window.localStorage.getItem("beryl-theme");
    var theme = stored === "light" || stored === "dark" ? stored :
      (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    if (theme === "dark") document.documentElement.classList.add("dark");
  } catch (e) {}
})();
`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-screen bg-background font-sans text-text antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
