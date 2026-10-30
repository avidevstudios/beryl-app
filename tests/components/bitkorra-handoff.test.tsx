import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { PaySheet } from "@/components/beryva/creator/pay-sheet";
import { MakePaidSheet } from "@/components/beryva/creator/make-paid-sheet";
import { PoweredByBitKorra } from "@/components/beryva/powered-by-bitkorra";

// Phase S-1: in the Beryl build (the default), Tip, Unlock and "Make this a
// paid post" never open a wallet here: they hand off to BitKorra in a new tab.

// Phase S-1: these are Beryl's screens, whichever brand the test run is built as.
vi.mock("@/lib/brand", async (importOriginal) => {
  const m = await importOriginal<typeof import("@/lib/brand")>();
  return { ...m, APP_BRAND: "beryl", BRAND: m.BRANDS.beryl };
});

afterEach(() => vi.unstubAllEnvs());

const wrap = (ui: ReactNode) => render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);
const ID = "0123456789abcdef01234567";

describe("Beryl hands money steps to BitKorra", () => {
  it("Tip opens BitKorra's tip page in a new tab, and asks nothing about wallets here", () => {
    vi.stubEnv("NEXT_PUBLIC_BITKORRA_URL", "https://bitkorra.example");
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    wrap(<PaySheet target={{ type: "channel_post", id: ID }} mode="tip" onClose={() => {}} />);
    const link = screen.getByRole("link", { name: /Continue in BitKorra/ });
    const url = new URL(link.getAttribute("href")!);
    expect(url.origin).toBe("https://bitkorra.example");
    expect(url.pathname).toBe("/wallet/creator/act");
    expect(url.searchParams.get("do")).toBe("tip");
    expect(url.searchParams.get("id")).toBe(ID);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("Unlock and Make this a paid post go to the same page with their own action", () => {
    vi.stubEnv("NEXT_PUBLIC_BITKORRA_URL", "https://bitkorra.example");
    const { unmount } = wrap(<PaySheet target={{ type: "community_post", id: ID }} mode="purchase" onClose={() => {}} />);
    expect(new URL(screen.getByRole("link", { name: /Continue in BitKorra/ }).getAttribute("href")!).searchParams.get("do")).toBe("unlock");
    unmount();
    wrap(<MakePaidSheet postType="channel_post" postId={ID} onClose={() => {}} />);
    expect(new URL(screen.getByRole("link", { name: /Continue in BitKorra/ }).getAttribute("href")!).searchParams.get("do")).toBe("paid");
  });

  it("the Wallet tab says it's powered by BitKorra and shows no balances", () => {
    vi.stubEnv("NEXT_PUBLIC_BITKORRA_URL", "https://bitkorra.example");
    render(<PoweredByBitKorra />);
    expect(screen.getByText("Powered by BitKorra")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open BitKorra/ })).toHaveAttribute("href", "https://bitkorra.example/wallet");
    expect(screen.getByText(/Test networks only/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\d+(\.\d+)? (ETH|SOL|USDC|BTC)/);
  });
});
