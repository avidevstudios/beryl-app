import { Inter } from "next/font/google";

/**
 * Phase UI: Inter, the one typeface of the new look (docs/design/new-ui/README.md,
 * "Type"). next/font downloads it at build time and serves it from this origin
 * (/_next/static/media), so the browser never contacts Google and CSP font-src
 * stays 'self'. Inter is under the SIL Open Font License 1.1.
 */
export const bodyFont = Inter({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500", "600", "700", "800"],
  display: "swap",
  variable: "--font-body",
});

/** Headings use the same face; kept as a name so older imports still work. */
export const displayFont = bodyFont;
