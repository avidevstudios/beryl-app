/**
 * Phase DOCS: the README's screenshots, taken from the live sites with
 * Playwright through "Try the demo" (no real account is used).
 *
 *   npx playwright install chromium     (once)
 *   npm run screenshots
 *
 * Saves PNGs in docs/screenshots/. Each run opens two demo accounts (one on
 * each app), which the daily job deletes after 24 hours. Override the sites
 * with SCREENSHOT_BITKORRA_URL and SCREENSHOT_BERYL_URL.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "@playwright/test";

const BITKORRA = (process.env.SCREENSHOT_BITKORRA_URL ?? "https://bitkorra.vercel.app").replace(/\/$/, "");
const BERYL = (process.env.SCREENSHOT_BERYL_URL ?? "https://berylchat.vercel.app").replace(/\/$/, "");
const OUT = join(process.cwd(), "docs", "screenshots");

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

async function shot(page: Page, name: string) {
  // Let images, fonts and live balances settle.
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(OUT, `${name}.png`) });
  console.log(`saved ${name}.png`);
}

async function startDemo(page: Page, base: string, landing: string) {
  await page.goto(`${base}${landing}`);
  await page.getByRole("button", { name: "Try the demo" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login") && url.pathname !== "/", { timeout: 30_000 });
}

async function bitkorra(browser: Browser) {
  const page = await browser.newPage({ viewport: DESKTOP, colorScheme: "dark" });
  await page.goto(BITKORRA);
  await shot(page, "bitkorra-landing");
  await startDemo(page, BITKORRA, "/");
  await shot(page, "bitkorra-wallet");
  for (const [path, name] of [
    ["/wallet/history", "bitkorra-history"],
    ["/wallet/send?asset=sol", "bitkorra-send"],
    ["/wallet/names", "bitkorra-names"],
    ["/wallet/swap", "bitkorra-swap"],
    ["/wallet/p2p", "bitkorra-p2p"],
  ] as const) {
    await page.goto(`${BITKORRA}${path}`);
    await shot(page, name);
  }
  const phone = await browser.newPage({ viewport: PHONE, colorScheme: "light", deviceScaleFactor: 2 });
  await phone.goto(BITKORRA);
  await shot(phone, "bitkorra-landing-phone");
  await page.close();
  await phone.close();
}

async function beryl(browser: Browser) {
  const page = await browser.newPage({ viewport: DESKTOP, colorScheme: "dark" });
  await startDemo(page, BERYL, "/login");
  await shot(page, "beryl-chats");
  await page.getByRole("link", { name: /Kemi/ }).first().click();
  await shot(page, "beryl-chat");
  await page.goto(`${BERYL}/channels`);
  await shot(page, "beryl-channels");
  await page.goto(`${BERYL}/status`);
  await shot(page, "beryl-status");
  await page.close();
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  try {
    await bitkorra(browser);
    await beryl(browser);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
