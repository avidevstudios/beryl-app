/**
 * Phase UI: draws both brands' favicons, app icons and share images in the new
 * look (docs/design/new-ui): a teal #00F0D0 tile with the brand's letter in
 * dark ink (#00222A), Inter 800, on the navy page colour #001020.
 *
 *   npx tsx scripts/brand-assets.ts
 *
 * Renders small HTML pages with Playwright (already a dev dependency) and
 * writes PNGs and a PNG-in-ICO favicon to public/brand/<brand>/. Inter comes
 * from Google Fonts for the drawing only; nothing here ships a font file.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "@playwright/test";

const BG = "#001020";
const ACCENT = "#00F0D0";
const INK = "#00222A";
const TEXT_2 = "#B5C7CE";
const MUTED = "#8FA6B0";

const BRANDS = {
  beryl: {
    name: "beryl",
    letter: "B",
    kicker: "CHATS · CALLS · EXPLORE",
    line: "Chats, calls, status and a video feed, with tips for creators through BitKorra.",
    note: null as string | null,
  },
  bitkorra: {
    name: "bitkorra",
    letter: "K",
    kicker: "NON-CUSTODIAL WALLET",
    line: "Keep your crypto, send it to anyone, swap coins, and buy or sell for naira with other people.",
    note: "Test networks only. No real money.",
  },
} as const;

type BrandKey = keyof typeof BRANDS;

const FONT = `<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=block" rel="stylesheet">`;

function page(body: string, w: number, h: number) {
  return `<!doctype html><html><head><meta charset="utf-8">${FONT}<style>
    html,body{margin:0;padding:0;background:transparent}
    body{width:${w}px;height:${h}px;font-family:Inter,sans-serif;-webkit-font-smoothing:antialiased}
  </style></head><body>${body}</body></html>`;
}

/** The tile alone: `inset` leaves room round it (maskable icons keep the mark in the middle 80 percent). */
function tile(letter: string, size: number, { inset = 0, square = false }: { inset?: number; square?: boolean } = {}) {
  const t = size - inset * 2;
  const radius = square ? 0 : Math.round(t * 0.31);
  const bg = inset > 0 ? BG : "transparent";
  return page(
    `<div style="width:${size}px;height:${size}px;background:${square ? ACCENT : bg};display:flex;align-items:center;justify-content:center">
      <div style="width:${t}px;height:${t}px;border-radius:${radius}px;background:${ACCENT};color:${INK};font-weight:800;font-size:${Math.round(t * 0.58)}px;line-height:1;display:flex;align-items:center;justify-content:center;letter-spacing:-0.02em">${letter}</div>
    </div>`,
    size,
    size
  );
}

function share(brand: BrandKey) {
  const b = BRANDS[brand];
  return page(
    `<div style="width:1200px;height:630px;box-sizing:border-box;background:${BG};color:#fff;padding:96px 96px 0;display:flex;flex-direction:column">
      <div style="display:flex;align-items:center;gap:28px">
        <div style="width:120px;height:120px;border-radius:37px;background:${ACCENT};color:${INK};font-weight:800;font-size:70px;line-height:1;display:flex;align-items:center;justify-content:center">${b.letter}</div>
        <div style="font-size:96px;font-weight:700;letter-spacing:-2px">${b.name}<span style="color:${ACCENT}">.</span></div>
      </div>
      <div style="margin-top:56px;font-size:18px;letter-spacing:6px;color:#CCEDF2">${b.kicker}</div>
      <div style="width:80px;height:6px;border-radius:3px;background:${ACCENT};margin:22px 0 24px"></div>
      <div style="font-size:36px;line-height:1.4;color:${TEXT_2};max-width:900px">${b.line}</div>
      ${b.note ? `<div style="margin-top:18px;font-size:26px;color:${MUTED}">${b.note}</div>` : ""}
    </div>`,
    1200,
    630
  );
}

async function render(p: Page, html: string, w: number, h: number, transparent: boolean): Promise<Buffer> {
  await p.setViewportSize({ width: w, height: h });
  await p.setContent(html, { waitUntil: "networkidle" });
  await p.evaluate(() => document.fonts.ready);
  return p.screenshot({ omitBackground: transparent, clip: { x: 0, y: 0, width: w, height: h } });
}

/** A favicon.ico holding PNGs (Windows Vista and every current browser read PNG entries). */
function ico(pngs: { size: number; data: Buffer }[]): Buffer {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngs.length, 4);
  const entries: Buffer[] = [];
  let offset = 6 + 16 * pngs.length;
  for (const { size, data } of pngs) {
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0);
    e.writeUInt8(size >= 256 ? 0 : size, 1);
    e.writeUInt8(0, 2);
    e.writeUInt8(0, 3);
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += data.length;
    entries.push(e);
  }
  return Buffer.concat([header, ...entries, ...pngs.map((p) => p.data)]);
}

function svgIcon(letter: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" rx="20" fill="${ACCENT}"/><text x="32" y="45" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-weight="800" font-size="37" fill="${INK}">${letter}</text></svg>\n`;
}

async function main() {
  const browser = await chromium.launch();
  try {
    const p = await browser.newPage({ deviceScaleFactor: 1 });
    for (const key of Object.keys(BRANDS) as BrandKey[]) {
      const b = BRANDS[key];
      const dir = join(process.cwd(), "public", "brand", key);
      const write = (name: string, data: Buffer | string) => {
        writeFileSync(join(dir, name), data);
        console.log(`wrote public/brand/${key}/${name}`);
      };
      write("icon-192.png", await render(p, tile(b.letter, 192), 192, 192, true));
      write("icon-512.png", await render(p, tile(b.letter, 512), 512, 512, true));
      write("icon-maskable-512.png", await render(p, tile(b.letter, 512, { inset: 51 }), 512, 512, false));
      // iOS rounds the corners itself: a full square.
      write("apple-icon.png", await render(p, tile(b.letter, 180, { square: true }), 180, 180, false));
      const sizes = [16, 32, 48];
      const favs = [];
      for (const size of sizes) favs.push({ size, data: await render(p, tile(b.letter, size), size, size, true) });
      write("favicon.ico", ico(favs));
      const og = await render(p, share(key), 1200, 630, false);
      write("opengraph-image.png", og);
      write("twitter-image.png", og);
      if (key === "bitkorra") write("icon.svg", svgIcon(b.letter));
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
