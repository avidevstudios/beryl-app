/**
 * Phase DOCS: the README's screenshots, taken from the live sites with
 * Playwright through "Try the demo" (no real account is used).
 *
 *   npx playwright install chromium     (once)
 *   npm run screenshots
 *
 * Saves PNGs in docs/screenshots/. Each run opens ONE demo account, on
 * BitKorra, and takes it to Beryl through the hand-off (/api/handoff, the
 * demo banner's link), so a run never uses more than one of "Try the
 * demo"'s 5 per IP address an hour. The daily job deletes the account
 * after 24 hours. Override the sites with SCREENSHOT_BITKORRA_URL and
 * SCREENSHOT_BERYL_URL.
 *
 * Every shot waits for that page's own content (a selector per page), for
 * the network to go quiet, and for every spinner and skeleton to be gone.
 * A page still loading, or showing an error, is reloaded and tried again;
 * after the last try the run stops rather than save a bad picture. It also
 * stops if a page shows an email address, or any text listed in
 * SCREENSHOT_FORBIDDEN (comma-separated, e.g. your own name and email).
 *
 * To redo one app's pictures only, set SCREENSHOT_ONLY=bitkorra or
 * SCREENSHOT_ONLY=beryl (still one demo account, started on BitKorra).
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Locator, type Page } from "@playwright/test";

const BITKORRA = (process.env.SCREENSHOT_BITKORRA_URL ?? "https://bitkorra.vercel.app").replace(/\/$/, "");
const BERYL = (process.env.SCREENSHOT_BERYL_URL ?? "https://berylchat.vercel.app").replace(/\/$/, "");
const OUT = join(process.cwd(), "docs", "screenshots");

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

/** Anything still loading: spinners (Spinner, Button's loader, refresh icons) and skeletons. */
const BUSY = ".animate-spin, .animate-shimmer";
/** Error states that must never end up in the README. */
const ERROR_TEXT = /Couldn['’]t |Something went wrong|isn['’]t available/;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/;
const FORBIDDEN = (process.env.SCREENSHOT_FORBIDDEN ?? "")
  .split(",")
  .map((t) => t.trim().toLowerCase())
  .filter(Boolean);
const TRIES = 3;

type Ready = (page: Page) => Locator;

async function visibleBusy(page: Page): Promise<number> {
  let n = 0;
  for (const el of await page.locator(BUSY).all()) if (await el.isVisible().catch(() => false)) n++;
  return n;
}

/** Why this page isn't ready to be photographed, or null when it is. */
async function notReady(page: Page, ready: Ready): Promise<string | null> {
  try {
    await ready(page).first().waitFor({ state: "visible", timeout: 30_000 });
  } catch {
    return "its content never appeared";
  }
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => undefined);
  // Spinners and skeletons have up to 20 seconds to go.
  const until = Date.now() + 20_000;
  while ((await visibleBusy(page)) > 0) {
    if (Date.now() > until) return "a spinner or skeleton is still showing";
    await page.waitForTimeout(500);
  }
  // Let images, fonts and the last render settle, then check again.
  await page.waitForTimeout(1500);
  if ((await visibleBusy(page)) > 0) return "a spinner or skeleton came back";
  const text = await page.locator("body").innerText();
  const error = text.match(ERROR_TEXT);
  if (error) return `it shows an error ("${error[0].trim()}")`;
  return null;
}

/** Stops the run (never retried): the page shows something private. */
async function checkPrivate(page: Page, name: string) {
  const text = await page.locator("body").innerText();
  if (EMAIL.test(text)) throw new Error(`${name}: the page shows an email address. Not saved.`);
  const lower = text.toLowerCase();
  if (FORBIDDEN.some((t) => lower.includes(t))) throw new Error(`${name}: the page shows text from SCREENSHOT_FORBIDDEN. Not saved.`);
}

async function shot(page: Page, name: string, ready: Ready) {
  for (let attempt = 1; attempt <= TRIES; attempt++) {
    const why = await notReady(page, ready);
    if (!why) {
      await checkPrivate(page, name);
      await page.screenshot({ path: join(OUT, `${name}.png`) });
      console.log(`saved ${name}.png${attempt > 1 ? ` (try ${attempt})` : ""}`);
      return;
    }
    console.log(`${name}: ${why}${attempt < TRIES ? ", reloading" : ""}`);
    if (attempt < TRIES) await page.reload();
  }
  // SCREENSHOT_DEBUG_DIR: keep a picture of the page that never got ready (outside docs/), to see why.
  const debug = process.env.SCREENSHOT_DEBUG_DIR;
  if (debug) await page.screenshot({ path: join(debug, `failed-${name}.png`) }).catch(() => undefined);
  throw new Error(`${name}: still not ready after ${TRIES} tries. Not saved.`);
}

/** Each page's own content: what has to be on screen before its picture is taken. */
const heading = (name: string | RegExp) => (page: Page) => page.getByRole("heading", { name, level: 1 });
const READY = {
  landing: (page: Page) => page.locator("#hero-title"),
  // The SOL balance itself, read from the network (not "…" or an error).
  wallet: (page: Page) => page.getByText(/^\d[\d.,]*\s+SOL$/).filter({ visible: true }),
  history: heading("Activity"),
  send: heading("Send"),
  names: heading("Names"),
  swap: heading("Swap"),
  p2p: heading("P2P"),
  chats: (page: Page) => page.getByRole("link", { name: /Kemi/ }),
  chat: (page: Page) => page.getByRole("button", { name: /^Voice call Kemi/ }),
  // Channels' Community tab: the demo community's seeded posts (Explore is empty for a demo account).
  channels: (page: Page) => page.getByText("Share what you're making this week", { exact: false }),
  // The cast's statuses, not just the heading.
  status: (page: Page) => page.locator("main").getByText(/Tolu|Kemi|Ada/),
} satisfies Record<string, Ready>;

async function startDemo(page: Page, base: string, landing: string) {
  // Wait for the page to finish loading: a click before React is ready does nothing.
  await page.goto(`${base}${landing}`, { waitUntil: "networkidle" });
  const started = page.waitForResponse((r) => r.url().endsWith("/api/demo/start"), { timeout: 30_000 });
  await page.getByRole("button", { name: "Try the demo" }).click();
  const res = await started;
  if (res.status() === 429) throw new Error(`${base}: "Try the demo" is rate-limited from this IP address (5 an hour). Try again later.`);
  if (!res.ok()) throw new Error(`${base}: "Try the demo" answered ${res.status()}.`);
  await page.waitForURL((url) => !url.pathname.startsWith("/login") && url.pathname !== "/", { timeout: 30_000, waitUntil: "commit" });
}

async function bitkorraShots(page: Page) {
  await shot(page, "bitkorra-wallet", READY.wallet);
  for (const [path, name, ready] of [
    ["/wallet/history", "bitkorra-history", READY.history],
    ["/wallet/send?asset=sol", "bitkorra-send", READY.send],
    ["/wallet/names", "bitkorra-names", READY.names],
    ["/wallet/swap", "bitkorra-swap", READY.swap],
    ["/wallet/p2p", "bitkorra-p2p", READY.p2p],
  ] as const) {
    await page.goto(`${BITKORRA}${path}`);
    await shot(page, name, ready);
  }
}

/**
 * The same demo account moves to Beryl with a one-time hand-off code, as the
 * demo banner's link does. The redirect isn't followed: the code is redeemed
 * on SCREENSHOT_BERYL_URL, so it never goes to whatever host BitKorra's
 * NEXT_PUBLIC_BERYL_URL names, and a wrong setting there is reported.
 */
async function toBeryl(page: Page): Promise<string> {
  const res = await page.request.get(`${BITKORRA}/api/handoff?next=${encodeURIComponent("/chat")}`, { maxRedirects: 0 });
  const location = res.headers()["location"];
  if (res.status() !== 303 || !location) throw new Error(`BitKorra's hand-off answered ${res.status()} without a redirect.`);
  const target = new URL(location, BITKORRA);
  const code = target.searchParams.get("code");
  if (target.pathname !== "/api/demo/enter" || !code) throw new Error("BitKorra's hand-off gave no demo code (is this a demo session?).");
  if (target.origin !== BERYL) {
    console.warn(`WARNING: BitKorra hands demo accounts to ${target.origin}, not ${BERYL}. Check NEXT_PUBLIC_BERYL_URL on the BitKorra project.`);
  }
  await page.goto(`${BERYL}/api/demo/enter?code=${encodeURIComponent(code)}&next=${encodeURIComponent("/chat")}`);
  const landed = new URL(page.url());
  if (landed.origin !== BERYL || !landed.pathname.startsWith("/chat")) throw new Error(`The hand-off to Beryl ended on ${landed.pathname}, not /chat.`);
  return BERYL;
}

async function berylShots(page: Page, beryl: string) {
  await shot(page, "beryl-chats", READY.chats);
  await READY.chats(page).first().click();
  await shot(page, "beryl-chat", READY.chat);
  await page.goto(`${beryl}/channels/community`);
  await shot(page, "beryl-channels", READY.channels);
  await page.goto(`${beryl}/status`);
  await shot(page, "beryl-status", READY.status);
}

/**
 * Phase UI: three laptop-size pictures per app (1440 x 900): the side menu,
 * and lists beside their detail (the chat list beside an open chat, the
 * wallet beside its detail pane).
 */
async function laptopShots(page: Page, base: string, app: "bitkorra" | "beryl") {
  await page.setViewportSize(DESKTOP);
  const list: [string, string, Ready][] =
    app === "bitkorra"
      ? [
          ["/wallet", "bitkorra-laptop-wallet", READY.wallet],
          ["/wallet/history", "bitkorra-laptop-history", READY.history],
          ["/wallet/swap", "bitkorra-laptop-swap", READY.swap],
        ]
      : [
          ["/chat", "beryl-laptop-chat", READY.chats],
          ["/channels/community", "beryl-laptop-channels", READY.channels],
          ["/status", "beryl-laptop-status", READY.status],
        ];
  for (const [path, name, ready] of list) {
    await page.goto(`${base}${path}`);
    if (name === "beryl-laptop-chat") {
      await READY.chats(page).first().click();
      await shot(page, name, READY.chat);
    } else {
      await shot(page, name, ready);
    }
  }
  await page.setViewportSize(PHONE);
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const only = process.env.SCREENSHOT_ONLY?.trim().toLowerCase();
  if (only && only !== "bitkorra" && only !== "beryl") throw new Error("SCREENSHOT_ONLY is bitkorra or beryl.");
  const browser = await chromium.launch();
  try {
    // One browser context: each site keeps its own session cookie, so the BitKorra session survives the trip to Beryl.
    // Phase UI: the README set is phone size (one dark theme), then three laptop pictures per app.
    const context = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 2, colorScheme: "dark" });
    const page = await context.newPage();
    if (only !== "beryl") {
      await page.goto(BITKORRA);
      await shot(page, "bitkorra-landing-phone", READY.landing);
      await page.setViewportSize(DESKTOP);
      await page.goto(BITKORRA);
      await shot(page, "bitkorra-landing", READY.landing);
      await page.setViewportSize(PHONE);
    }
    await startDemo(page, BITKORRA, "/");
    if (only !== "beryl") {
      await bitkorraShots(page);
      await laptopShots(page, BITKORRA, "bitkorra");
    }
    if (only !== "bitkorra") {
      const beryl = await toBeryl(page);
      await berylShots(page, beryl);
      await laptopShots(page, beryl, "beryl");
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
