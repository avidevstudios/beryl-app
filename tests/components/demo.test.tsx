import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
import { DemoPill, timeLeftText } from "@/components/demo/demo-banner";
import { TryDemoButton } from "@/components/demo/try-demo-button";
import { demoKeyTarget } from "@/components/demo/demo-key-redirect";
import { viaHandoff } from "@/lib/brand";

// Phase DEMO: the demo's visible pieces.

afterEach(() => {
  vi.unstubAllGlobals();
});

const wrap = (ui: ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });

function me(demo: { expiresAt: string } | null) {
  return { user: { userId: "u1", email: "", name: "Ife (demo)", username: "demo.abc", avatarUrl: null, bio: null, hasChannel: false, phoneNumber: null, phoneVerified: false, privacy: {}, demo }, channelProfile: null };
}

describe("the demo pill", () => {
  it("tells a demo account when it's deleted, that the coins are test coins, and opens the other app as the same account", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json(me({ expiresAt: new Date(Date.now() + 23.5 * 3600_000).toISOString() }))));
    wrap(<DemoPill />);
    // Phase UI: a small "Demo" pill; the details open in a bottom sheet.
    const pill = await screen.findByRole("button", { name: "Demo account: details" });
    expect(pill).toHaveTextContent("Demo");
    expect(screen.queryByRole("region", { name: "Demo account" })).toBeNull();
    fireEvent.click(pill);
    expect(screen.getByRole("dialog", { name: "Demo" })).toBeInTheDocument();
    const region = screen.getByRole("region", { name: "Demo account" });
    expect(region).toHaveTextContent("Demo account, deleted in");
    expect(region).toHaveTextContent("deleted in about 23 hours");
    expect(region).toHaveTextContent("Test coins only");
    const link = screen.getByRole("link", { name: /Open/ });
    expect(link.getAttribute("href")).toMatch(/^\/api\/handoff\?next=/);
    expect(screen.getByRole("button", { name: "Leave and make your own account" })).toBeInTheDocument();
  });

  it("shows nothing to a real account", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(me(null)));
    vi.stubGlobal("fetch", fetchMock);
    const { container } = wrap(<DemoPill />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("counts down in hours, then minutes", () => {
    const now = Date.parse("2026-11-05T12:00:00Z");
    expect(timeLeftText("2026-11-06T11:30:00Z", now)).toBe("about 23 hours");
    expect(timeLeftText("2026-11-05T13:10:00Z", now)).toBe("about 1 hour");
    expect(timeLeftText("2026-11-05T12:40:00Z", now)).toBe("about 40 minutes");
    expect(timeLeftText("2026-11-05T11:00:00Z", now)).toBe("about 1 minute");
  });
});

describe("Try the demo", () => {
  it("asks the server for a demo account and opens it", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ next: "/wallet", hasWallet: true }));
    vi.stubGlobal("fetch", fetchMock);
    const assign = vi.fn();
    const original = window.location;
    Object.defineProperty(window, "location", { configurable: true, value: { ...original, assign } });
    try {
      render(<TryDemoButton />);
      fireEvent.click(screen.getByRole("button", { name: "Try the demo" }));
      await waitFor(() => expect(assign).toHaveBeenCalledWith("/wallet"));
      expect(fetchMock.mock.calls[0]![0]).toBe("/api/demo/start");
      expect(fetchMock.mock.calls[0]![1]).toMatchObject({ method: "POST" });
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: original });
    }
  });

  it("says plainly when too many demos were opened from here", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ error: { message: "Too many requests.", code: "rate_limited" } }, 429)));
    render(<TryDemoButton />);
    fireEvent.click(screen.getByRole("button", { name: "Try the demo" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many demo accounts were opened from here just now. Try again in an hour.");
  });
});

describe("links and key pages", () => {
  it("a demo account never gets a key page: a send's confirm step goes to the demo confirm page, anything else to the wallet", () => {
    expect(demoKeyTarget("/wallet/keys/send/0123456789abcdef01234567")).toBe("/wallet/demo/confirm/0123456789abcdef01234567");
    expect(demoKeyTarget("/wallet/keys/unlock")).toBe("/wallet");
    expect(demoKeyTarget("/wallet/keys/phrase")).toBe("/wallet");
    expect(demoKeyTarget("/wallet/keys/send/not-an-id")).toBe("/wallet");
  });

  it("links to the other app go through /api/handoff with only a path", () => {
    expect(viaHandoff("https://bitkorra.example/wallet/send?chat=1")).toBe(`/api/handoff?next=${encodeURIComponent("/wallet/send?chat=1")}`);
    expect(viaHandoff("/wallet")).toBe("/api/handoff?next=%2Fwallet");
  });
});

// Copy rules (LEGAL_AND_LAUNCH_CHECKLIST.md Part 2) for every file this phase added text to, and the BitKorra admin's branding.
const BANNED = ["elevate", "unleash", "seamless", "revolutionize", "supercharge", "empower", "game-changer", "cutting-edge"];

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}

describe("copy and branding", () => {
  it("the demo's text has no em dashes and none of the banned words", () => {
    const root = process.cwd();
    const files = [...filesUnder(join(root, "components/demo")), ...filesUnder(join(root, "server/demo")), join(root, "components/landing/bitkorra-landing.tsx"), join(root, "app/(auth)/login/page.tsx")];
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      expect(text, f).not.toContain("—");
      for (const word of BANNED) expect(text.toLowerCase(), `${f}: ${word}`).not.toContain(word);
    }
  });

  it("the BitKorra admin console says BitKorra, and its way out goes to BitKorra", () => {
    const root = process.cwd();
    const admin = filesUnder(join(root, "components/admin")).map((f) => readFileSync(f, "utf8")).join("\n");
    expect(admin).not.toContain("Beryl admin console");
    expect(admin).not.toContain("Back to Beryl");
    expect(admin).not.toContain("Beryl sign-in");
    expect(admin).toContain("BitKorra admin console");
    expect(admin).toContain("Back to BitKorra");
  });
});
