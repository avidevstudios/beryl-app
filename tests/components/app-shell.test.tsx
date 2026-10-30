import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppShell } from "@/components/nav/app-shell";
import { ThemeProvider } from "@/components/theme-provider";
import { MAIN_NAV, isFocusedScreen, isImmersiveScreen } from "@/components/nav/nav-config";
import { themeInitScript } from "@/lib/theme";

// Phase S-1: Beryl's shell, whichever brand the test run is built as.
vi.mock("@/lib/brand", async (importOriginal) => {
  const m = await importOriginal<typeof import("@/lib/brand")>();
  return { ...m, APP_BRAND: "beryl", BRAND: m.BRANDS.beryl };
});

let pathname = "/chat";
vi.mock("next/navigation", () => ({ usePathname: () => pathname, useRouter: () => ({ push: vi.fn() }) }));

function renderShell() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ThemeProvider>
        <AppShell>
          <h1>Page</h1>
        </AppShell>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

describe("App shell navigation", () => {
  beforeEach(() => {
    pathname = "/chat";
    window.localStorage.clear();
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (url: string) => ({
        ok: true,
        json: async () =>
          String(url).includes("/api/status/unseen")
            ? { count: 2 }
            : String(url).includes("unread-count")
              ? { unreadCount: 4 }
              : String(url).includes("/api/auth/me")
                ? { user: { userId: "me1", name: "Vera Obi", username: "vera", avatarUrl: null } }
                : { items: [], nextCursor: null, unreadCount: 4 },
      }))
    );
  });

  afterEach(() => vi.unstubAllGlobals());

  it("every main area is reachable from the bar and the side navigation, with the active one marked", async () => {
    renderShell();
    const navs = screen.getAllByRole("navigation", { name: "Main" });
    expect(navs).toHaveLength(2); // phone tab bar + rail/sidebar (CSS shows one per width)
    for (const nav of navs) {
      for (const item of MAIN_NAV) {
        const link = within(nav).getByRole("link", { name: new RegExp(`^${item.label}`) });
        expect(link).toHaveAttribute("href", item.href);
      }
      expect(within(nav).getByRole("link", { name: /^Chats/ })).toHaveAttribute("aria-current", "page");
    }
    expect(MAIN_NAV.map((i) => i.label)).toEqual(["Calls", "Status", "Channels", "Chats", "Wallet"]);
    // Same order in the phone tab bar and the rail/sidebar.
    for (const nav of navs) {
      const labels = within(nav)
        .getAllByRole("link")
        .map((l) => l.textContent?.trim())
        .filter((t): t is string => MAIN_NAV.some((i) => i.label === t));
      expect(labels).toEqual(["Calls", "Status", "Channels", "Chats", "Wallet"]);
    }
    expect(within(navs[0]!).getByRole("link", { name: "Wallet" })).toHaveAttribute("href", "/wallet");
  });

  it("Search, notifications and the account menu (profile, settings, theme, log out) are reachable", async () => {
    const user = userEvent.setup();
    renderShell();
    expect(screen.getAllByRole("link", { name: "Search" })[0]).toHaveAttribute("href", "/search");

    const bells = await screen.findAllByRole("button", { name: "Notifications, 4 unread" });
    expect(bells.length).toBeGreaterThan(0);

    const account = screen.getAllByRole("button", { name: "Your account" })[0]!;
    await user.click(account);
    const menu = await screen.findByRole("menu", { name: "Your account" });
    await waitFor(() => expect(within(menu).getByRole("menuitem", { name: "Your profile" })).toHaveAttribute("href", "/u/me1"));
    expect(within(menu).getByRole("menuitem", { name: "Settings" })).toHaveAttribute("href", "/settings");
    expect(within(menu).getByRole("menuitem", { name: "Log out" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitemradio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");

    await user.click(within(menu).getByRole("menuitemradio", { name: "Light" }));
    expect(document.documentElement).not.toHaveClass("dark");
    expect(window.localStorage.getItem("beryl-theme")).toBe("light");
  });

  it("the Status item says when there are unseen updates", async () => {
    renderShell();
    const links = await screen.findAllByRole("link", { name: "Status, 2 with new updates" });
    expect(links).toHaveLength(2);
  });

  it("focused screens hide the phone top bar and tab bar but keep the side navigation", () => {
    pathname = "/chat/abc";
    renderShell();
    expect(screen.getAllByRole("navigation", { name: "Main" })).toHaveLength(1);
    expect(screen.queryByRole("banner")).not.toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveTextContent("Page");
  });

  it("Channels is full screen on phones: no top bar, the tab bar floats over the feed", () => {
    pathname = "/channels";
    renderShell();
    expect(screen.queryByRole("banner")).not.toBeInTheDocument();
    expect(screen.getAllByRole("navigation", { name: "Main" })).toHaveLength(2);
    expect(screen.getByRole("main").className).not.toContain("pb-[calc(100px");
    expect(isImmersiveScreen("/channels/v/abc")).toBe(true);
    expect(isImmersiveScreen("/channel/ann")).toBe(false);
  });

  it("has a skip link to the main content", () => {
    renderShell();
    expect(screen.getByRole("link", { name: "Skip to content" })).toHaveAttribute("href", "#main");
    expect(screen.getByRole("main")).toHaveAttribute("id", "main");
  });
});

describe("isFocusedScreen", () => {
  it("covers chats, groups, group info and settings sub-pages, not the main lists", () => {
    for (const p of ["/chat/abc", "/chat/new", "/groups/g1", "/groups/g1/info", "/groups/new", "/settings/privacy"]) expect(isFocusedScreen(p)).toBe(true);
    for (const p of ["/chat", "/status", "/calls", "/channels", "/settings", "/search", "/notifications", "/u/1"]) expect(isFocusedScreen(p)).toBe(false);
  });
});

describe("theme script (runs before first paint)", () => {
  const run = () => new Function(themeInitScript)();

  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.className = "";
    delete document.documentElement.dataset.effects;
  });
  afterEach(() => vi.unstubAllGlobals());

  it("defaults to dark when nothing is stored", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    run();
    expect(document.documentElement).toHaveClass("dark");
    expect(document.documentElement.style.colorScheme).toBe("dark");
  });

  it("applies a stored light theme, System following the device, and the effects switch", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    window.localStorage.setItem("beryl-theme", "light");
    window.localStorage.setItem("beryl-effects", "off");
    run();
    expect(document.documentElement).not.toHaveClass("dark");
    expect(document.documentElement.dataset.effects).toBe("off");

    window.localStorage.setItem("beryl-theme", "system");
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    run();
    expect(document.documentElement).toHaveClass("dark");
  });
});
