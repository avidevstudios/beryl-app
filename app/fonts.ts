import { Bricolage_Grotesque, Instrument_Sans } from "next/font/google";

/**
 * Phase D-1: the spec's two fonts (DESIGN_SPEC.md 3.3). next/font downloads
 * them at build time and serves them from this origin (/_next/static/media),
 * so the browser never contacts Google and CSP font-src stays 'self'.
 * Both are under the SIL Open Font License 1.1.
 */

/** Headings: Bricolage Grotesque, weight 500 only. */
export const displayFont = Bricolage_Grotesque({
  subsets: ["latin", "latin-ext"],
  weight: "500",
  display: "swap",
  variable: "--font-display",
});

/** Body and UI: Instrument Sans, weights 400 and 500 only. */
export const bodyFont = Instrument_Sans({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500"],
  display: "swap",
  variable: "--font-body",
});
