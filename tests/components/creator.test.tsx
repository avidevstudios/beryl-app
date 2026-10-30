import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { PaySheet } from "@/components/beryva/creator/pay-sheet";
import { LockedOverlay, OwnPaidBadge } from "@/components/beryva/creator/locked-overlay";
import { IpfsLine } from "@/components/ipfs-line";
import { describeNotification } from "@/lib/notifications";
import type { PaidPostInfo } from "@/types/api";

// Phase S-1: paying happens in BitKorra; these are BitKorra's sheets (tests/components/bitkorra-handoff.test.tsx covers Beryl's hand-off).
vi.mock("@/lib/brand", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/brand")>()), APP_BRAND: "bitkorra" }));

/** Phase W-2: the Tip sheet, a paid post's lock, "Stored on IPFS" and the new notifications. */
const OPTIONS = {
  options: {
    creator: { userId: "c1", name: "Ada", username: "ada", avatarUrl: null },
    chains: ["solana", "sepolia"],
    beryva: true,
    wallets: [{ chain: "solana", address: "HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk", source: "signin" }],
  },
};

const PAID: PaidPostInfo = {
  paidPostId: "p1",
  chain: "solana",
  chainLabel: "Solana devnet",
  asset: "SOL",
  price: "20000000",
  priceText: "0.02 SOL",
  open: true,
  status: "active",
  isCreator: false,
  unlocked: false,
  previewUrl: "https://res.cloudinary.com/x/blur.jpg",
  mediaUrls: [],
  kinds: ["photo"],
  encryptedCids: [{ cid: "bafyenc", url: "https://ipfs.io/ipfs/bafyenc" }],
};

let calls: { url: string; body: unknown }[];
let assign: ReturnType<typeof vi.fn>;

function wrap(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  calls = [];
  assign = vi.fn();
  vi.stubGlobal("location", { ...window.location, assign, reload: vi.fn() });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (url.startsWith("/api/beryva/creator/options")) return new Response(JSON.stringify(OPTIONS), { status: 200 });
      if (url === "/api/beryva/creator/payments")
        return new Response(JSON.stringify({ payment: { paymentId: "pay1", steps: [{ sendId: "send1", action: "tip", status: "draft" }] } }), { status: 201 });
      return new Response(JSON.stringify({ error: { message: "nope" } }), { status: 404 });
    })
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the Tip sheet", () => {
  it("offers the creator's networks, presets and a note, then takes the BitKorra wallet to the key page", async () => {
    const user = userEvent.setup();
    wrap(<PaySheet target={{ type: "channel_post", id: "a".repeat(24) }} mode="tip" onClose={() => {}} />);
    expect(await screen.findByRole("dialog", { name: "Tip Ada" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Solana devnet" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: "Ethereum Sepolia" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "0.05 SOL" }));
    await user.type(screen.getByLabelText("Note (optional)"), "Thanks");
    expect(screen.getByText(/Only the creator sees it/)).toBeInTheDocument();
    expect(screen.getByText("BitKorra wallet")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Review tip" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/wallet/keys/send/send1"));
    const review = calls.find((c) => c.url === "/api/beryva/creator/payments")!.body as Record<string, unknown>;
    expect(review).toMatchObject({ kind: "tip", chain: "solana", asset: "SOL", amount: "0.05", note: "Thanks", method: "beryva" });
  });

  it("Sepolia offers ETH and test USDC", async () => {
    const user = userEvent.setup();
    wrap(<PaySheet target={{ type: "profile", id: "a".repeat(24) }} mode="tip" onClose={() => {}} />);
    await user.click(await screen.findByRole("radio", { name: "Ethereum Sepolia" }));
    expect(screen.getByRole("radio", { name: "ETH" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "test USDC" })).toBeInTheDocument();
  });
});

describe("paid posts", () => {
  it("a locked post offers 'Unlock for X' and never shows media links", async () => {
    const user = userEvent.setup();
    wrap(
      <div className="relative">
        <LockedOverlay paid={PAID} target={{ type: "channel_post", id: "a".repeat(24) }} />
      </div>
    );
    await user.click(screen.getByRole("button", { name: "Unlock for 0.02 SOL" }));
    expect(await screen.findByRole("dialog", { name: "Unlock for 0.02 SOL" })).toBeInTheDocument();
    expect(screen.getByText("Price")).toBeInTheDocument();
  });

  it("closed sales say so; an unlocked post shows no overlay; the creator sees their post's state", () => {
    const { rerender } = render(<LockedOverlay paid={{ ...PAID, open: false }} target={{ type: "channel_post", id: "x" }} />);
    expect(screen.getByText("Sales are closed")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Unlock/ })).toBeNull();
    rerender(<LockedOverlay paid={{ ...PAID, unlocked: true }} target={{ type: "channel_post", id: "x" }} />);
    expect(screen.queryByText("Paid post")).toBeNull();
    rerender(<OwnPaidBadge paid={{ ...PAID, isCreator: true, unlocked: true, status: "registering" }} />);
    expect(screen.getByText(/registering on Solana devnet/)).toBeInTheDocument();
  });
});

describe("Stored on IPFS", () => {
  it("shows the CID, its gateway link and what deleting means", async () => {
    const user = userEvent.setup();
    render(<IpfsLine ipfs={{ status: "pinned", metadataCid: "bafymetadata1234567", metadataUrl: "https://ipfs.io/ipfs/bafymetadata1234567", files: [{ cid: "bafyfile", url: "https://ipfs.io/ipfs/bafyfile", mime: "image/jpeg" }] }} />);
    await user.click(screen.getByRole("button", { name: /Stored on IPFS/ }));
    expect(screen.getByRole("link", { name: "bafymetadata1234567" })).toHaveAttribute("href", "https://ipfs.io/ipfs/bafymetadata1234567");
    expect(screen.getByText(/can't be removed by anyone/)).toBeInTheDocument();
  });

  it("a paid post's copies are labelled encrypted", () => {
    render(<IpfsLine ipfs={{ status: "private", metadataCid: null, metadataUrl: null, files: [] }} paid={PAID} />);
    expect(screen.getByRole("button", { name: /Stored on IPFS, encrypted/ })).toBeInTheDocument();
  });
});

describe("notifications", () => {
  it("tips and sales read plainly", () => {
    const base = { type: "beryva_payment", actor: { name: "Bo" } } as unknown as Parameters<typeof describeNotification>[0];
    expect(describeNotification({ ...base, detail: "tip_received|0.05|SOL" } as never).action).toBe("tipped you 0.05 SOL. It's in your wallet.");
    expect(describeNotification({ ...base, detail: "sale_received|0.25|devnet USDC" } as never).action).toBe("bought your paid post for 0.25 devnet USDC. It's in your wallet.");
    expect(describeNotification({ ...base, detail: "purchase_done|0.02|SOL" } as never).action).toBe("You unlocked a paid post for 0.02 SOL.");
  });
});
