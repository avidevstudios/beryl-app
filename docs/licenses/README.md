# Licence records for shipped fonts, icons and images

Kept for the owner's checklist (Part 1, section 4: "keep license records").

| Asset | Where it is used | Source | Licence |
|---|---|---|---|
| Bricolage Grotesque (weight 500) | Headings | Google Fonts, built into the app by `next/font` (`app/fonts.ts`), served from Beryl's own domain | SIL Open Font License 1.1, `BricolageGrotesque-OFL.txt` |
| Instrument Sans (weights 400, 500) | Body and interface text | Google Fonts, same as above | SIL Open Font License 1.1, `InstrumentSans-OFL.txt` |
| Lucide icons (`lucide-react`) | All interface icons | npm package | ISC, with parts from Feather under MIT (see `node_modules/lucide-react/LICENSE`) |
| Logo tile, favicon, app icons, share image (`app/favicon.ico`, `app/icon.png`, `app/apple-icon.png`, `app/opengraph-image.png`, `app/twitter-image.png`, `public/icons/*`) | Browser tab, home screen, link previews | Made for Beryl in phase D-1: an orange tile with the letter B set in Bricolage Grotesque | Beryl's own. The OFL allows using the font in images like these. |
| Grain tile (`public/noise.png`) | Page background texture | Generated for Beryl in phase D-1 (random noise) | Beryl's own |

The OFL lets the fonts be used, bundled and embedded in the app. It does not allow selling the font files on their own, and a modified font may not use the original names.
