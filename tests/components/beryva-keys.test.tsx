import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ToastProvider } from "@/components/ui/toast";
import type { KeyStatusView, WalletAssetView } from "@/types/beryva";

// Phase I-4: the main Beryva wallet screens. The key worker and the lock
// flows are mocked (their cryptography is tested in tests/beryva/*).

const keysMock = vi.hoisted(() => ({
  deviceInfo: vi.fn(),
  createWallet: vi.fn(),
  restoreWallet: vi.fn(),
  words: vi.fn(),
  wipe: vi.fn(),
}));
const flowsMock = vi.hoisted(() => ({
  pinTry: vi.fn(),
  passkeyTry: vi.fn(),
  addPasskey: vi.fn(),
  startSetupDevice: vi.fn(),
  finishSetup: vi.fn(),
  joinAsDevice: vi.fn(),
}));
vi.mock("@/lib/beryva/keys/key-client", () => ({ keys: keysMock, stopKeyWorker: vi.fn() }));
vi.mock("@/lib/beryva/keys/flows", () => flowsMock);
vi.mock("@/lib/beryva/keys/webauthn", () => ({ passkeysSupported: () => true, PasskeyCancelledError: class extends Error {} }));
vi.mock("@/lib/beryva/keys/device-store", () => ({ getDevice: vi.fn().mockResolvedValue({ deviceId: "11111111-1111-4111-8111-111111111111" }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/wallet" }));

import { SetupFlow } from "@/components/beryva/keys/setup-flow";
import { UnlockScreen } from "@/components/beryva/keys/unlock-screen";
import { RestoreFlow } from "@/components/beryva/keys/restore-flow";
import { ReceiveScreen } from "@/components/beryva/receive-screen";
import { SecurityScreen } from "@/components/beryva/security-screen";
import { InAppWallet } from "@/components/beryva/in-app-wallet";
import { KeyPageFrame } from "@/components/beryva/keys/key-page-frame";

const WORDS = "abandon ability able about above absent absorb abstract absurd abuse access accident".split(" ");
const DEVICE = "11111111-1111-4111-8111-111111111111";
const ADDRESSES = { evm: "0x9858EfFD232B4033E47d90003D41EC34EcaEda94", sol: "HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk", btc: "tb1q6rz28mcfaxtmd6v789l9rrlrusdprr9pqcpvkl" };

function status(over: Partial<KeyStatusView> = {}): KeyStatusView {
  return {
    opened: true,
    hasWallet: true,
    unlocked: false,
    unlock: null,
    addresses: null,
    createdAt: new Date().toISOString(),
    passkeyCount: 0,
    device: { deviceId: DEVICE, label: "Chrome on Windows", status: "active", pinSet: true, pinDisabled: false, lockedUntil: null, attemptsLeft: 10, current: true },
    startOver: null,
    ...over,
  };
}

const asset = (key: WalletAssetView["key"], over: Partial<WalletAssetView> = {}): WalletAssetView => ({
  key,
  symbol: key,
  name: { ETH: "Sepolia ETH", USDC: "Test USDC", SOL: "Devnet SOL", BTC: "Signet BTC" }[key],
  network: { ETH: "Ethereum Sepolia (test network)", USDC: "Ethereum Sepolia (test network)", SOL: "Solana devnet (test network)", BTC: "Bitcoin signet (test network)" }[key],
  address: key === "SOL" ? ADDRESSES.sol : key === "BTC" ? ADDRESSES.btc : ADDRESSES.evm,
  explorerUrl: "https://example.test",
  explorerName: "Explorer",
  faucets: [],
  ok: true,
  amount: "1",
  formatted: "1.5",
  error: null,
  ...over,
});

let routes: Record<string, unknown>;
function stubFetch() {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${url}`;
      const hit = Object.entries(routes).find(([k]) => key.startsWith(k));
      const out = (hit?.[1] ?? { ok: true }) as unknown;
      const isError = typeof out === "object" && out !== null && "__status" in (out as object);
      return { ok: !isError, status: isError ? (out as { __status: number }).__status : 200, json: async () => out };
    })
  );
}

const withClient = (node: ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider>{node}</ToastProvider>
    </QueryClientProvider>
  );

const assign = vi.fn();
const replace = vi.fn();
beforeEach(() => {
  routes = {};
  stubFetch();
  for (const m of [...Object.values(keysMock), ...Object.values(flowsMock)]) m.mockReset();
  keysMock.wipe.mockResolvedValue(null);
  keysMock.deviceInfo.mockResolvedValue({ deviceId: DEVICE, signingPublicKey: "x", hasPinSlot: true, lockProofPublicKey: "02ab" });
  vi.stubGlobal("location", { ...window.location, assign, replace, reload: vi.fn(), pathname: "/wallet/keys/setup", href: "http://localhost/wallet/keys/setup" });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  assign.mockReset();
  replace.mockReset();
});

describe("setup", () => {
  it("phrase hidden until revealed, 3-word check, weak PIN refused, then the wallet is created and a passkey offered", async () => {
    const user = userEvent.setup();
    routes = { "GET /api/beryva/keys/status": { status: status({ hasWallet: false, device: null }) } };
    keysMock.createWallet.mockResolvedValue({ words: WORDS, addresses: ADDRESSES, lockProofPublicKey: "02ab" });
    // Registering the device takes a moment, as in the browser (the words must survive it).
    flowsMock.startSetupDevice.mockImplementation(() => new Promise((r) => setTimeout(() => r(DEVICE), 50)));
    flowsMock.pinTry.mockResolvedValue({ ok: true });
    flowsMock.finishSetup.mockResolvedValue({ replaced: false });
    withClient(<SetupFlow userId="u1" />);

    await user.click(await screen.findByRole("button", { name: /Create my wallet/ }));
    const written = await screen.findByRole("button", { name: "I've written it down" });
    expect(written).toBeDisabled();
    expect(screen.queryByRole("list", { name: /recovery phrase/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: /Reveal recovery phrase/ }));
    const grid = screen.getByRole("list", { name: /recovery phrase/ });
    expect(within(grid).getAllByRole("listitem")).toHaveLength(12);
    expect(screen.getByText(/nobody can recover it for you/)).toBeInTheDocument();
    await user.click(written);

    // Wrong picks first.
    const groups = screen.getAllByRole("group");
    expect(groups).toHaveLength(3);
    for (const g of groups) {
      const n = Number(/Word #(\d+)/.exec(g.textContent ?? "")![1]);
      const wrong = within(g).getAllByRole("radio").find((r) => (r as HTMLInputElement).value !== WORDS[n - 1])!;
      await user.click(wrong);
    }
    await user.click(screen.getByRole("button", { name: "Check words" }));
    expect(screen.getByRole("alert")).toHaveTextContent("That's not right");
    for (const g of screen.getAllByRole("group")) {
      const n = Number(/Word #(\d+)/.exec(g.textContent ?? "")![1]);
      await user.click(within(g).getByRole("radio", { name: WORDS[n - 1] }));
    }
    await user.click(screen.getByRole("button", { name: "Check words" }));

    await user.type(await screen.findByLabelText(/Choose a 6-digit PIN/), "123456");
    await user.type(screen.getByLabelText("Type it again"), "123456");
    await user.click(screen.getByRole("button", { name: /Set PIN and create wallet/ }));
    expect(await screen.findByText(/Don't use a run like 123456/)).toBeInTheDocument();
    expect(flowsMock.pinTry).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText(/Choose a 6-digit PIN/), "482913");
    await user.type(screen.getByLabelText("Type it again"), "482913");
    await user.click(screen.getByRole("button", { name: /Set PIN and create wallet/ }));
    await screen.findByRole("heading", { name: "Add a passkey" });
    expect(flowsMock.pinTry).toHaveBeenCalledWith({ userId: "u1", deviceId: DEVICE, pin: "482913", intent: "new_pin", staged: true, proof: false });
    expect(flowsMock.finishSetup).toHaveBeenCalledWith("u1", DEVICE);
    expect(screen.queryByText(WORDS[0]!)).toBeNull(); // the words are gone from the screen

    await user.click(screen.getByRole("button", { name: "Not now" }));
    expect(await screen.findByRole("heading", { name: "Your BitKorra wallet is ready" })).toBeInTheDocument();
    expect(keysMock.wipe).toHaveBeenCalled();
  });
});

describe("lock screen", () => {
  it("PIN on this device: a wrong PIN says how many tries are left; the right one goes on", async () => {
    const user = userEvent.setup();
    routes = { "GET /api/beryva/keys/status": { status: status({ passkeyCount: 1 }) } };
    flowsMock.pinTry.mockResolvedValueOnce({
      ok: false,
      wrongPin: true,
      device: { ...status().device!, attemptsLeft: 7 },
    });
    flowsMock.pinTry.mockResolvedValueOnce({ ok: true });
    withClient(<UnlockScreen userId="u1" next="/wallet/receive/eth" />);
    const pin = await screen.findByLabelText("BitKorra PIN");
    expect(screen.getByRole("button", { name: /Use a passkey/ })).toBeInTheDocument();
    await user.type(pin, "111111");
    await user.click(screen.getByRole("button", { name: "Unlock" }));
    expect(await screen.findByText(/7 tries left/)).toBeInTheDocument();
    await user.type(screen.getByLabelText("BitKorra PIN"), "482913");
    await user.click(screen.getByRole("button", { name: "Unlock" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/wallet/receive/eth"));
    expect(flowsMock.pinTry).toHaveBeenLastCalledWith({ userId: "u1", deviceId: DEVICE, pin: "482913", intent: "unlock" });
  });

  it("while waiting after wrong PINs, the wait is explained, not an error", async () => {
    const until = new Date(Date.now() + 5 * 60_000).toISOString();
    routes = { "GET /api/beryva/keys/status": { status: status({ device: { ...status().device!, lockedUntil: until, attemptsLeft: 5 } }) } };
    withClient(<UnlockScreen userId="u1" next="/wallet" />);
    expect(await screen.findByText("Too many wrong PINs")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Unlock" })).toBeNull();
  });

  it("a new device: passkey or recovery phrase, and the start-over link for those who lost everything", async () => {
    keysMock.deviceInfo.mockResolvedValue(null);
    routes = { "GET /api/beryva/keys/status": { status: status({ device: null, passkeyCount: 1 }) } };
    withClient(<UnlockScreen userId="u1" next="/wallet" />);
    expect(await screen.findByRole("heading", { name: /isn't on this device yet/ })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /Restore with recovery phrase/ })[0]).toHaveAttribute("href", "/wallet/keys/restore");
    expect(screen.getByRole("link", { name: /start over with a new wallet/ })).toHaveAttribute("href", "/wallet/start-over");
    expect(screen.getByText(/nobody can recover the wallet, not even BitKorra support/)).toBeInTheDocument();
  });

  it("the key-page frame shows Locked and the test network, with a plain link back", () => {
    vi.stubGlobal("performance", { getEntriesByType: () => [{ name: "http://localhost/wallet/keys/unlock" }] });
    withClient(
      <KeyPageFrame title="Unlock BitKorra">
        <p>inside</p>
      </KeyPageFrame>
    );
    expect(screen.getByText("Locked")).toBeInTheDocument();
    expect(screen.getByText("Test network")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Wallet/ })).toHaveAttribute("href", "/wallet");
  });
});

describe("restore", () => {
  it("explains bad words, and refuses a phrase from another wallet", async () => {
    const user = userEvent.setup();
    routes = { "GET /api/beryva/keys/status": { status: status({ device: null }) } };
    keysMock.restoreWallet.mockResolvedValueOnce({ ok: false, reason: "unknown_word", word: "beryl" });
    keysMock.restoreWallet.mockResolvedValueOnce({ ok: true, addresses: ADDRESSES, lockProofPublicKey: "02ab" });
    const { ApiError } = await import("@/lib/api-client");
    flowsMock.joinAsDevice.mockRejectedValueOnce(new ApiError(400, "That recovery phrase belongs to a different wallet. Check the words and try again.", "phrase_mismatch"));
    withClient(<RestoreFlow userId="u1" />);
    expect(await screen.findByText(/Only type your recovery phrase here/)).toBeInTheDocument();
    const box = screen.getByLabelText("Your 12 words, in order");
    expect(box).toHaveAttribute("autocomplete", "off");
    expect(box).toHaveAttribute("spellcheck", "false");
    await user.type(box, "beryl words");
    await user.click(screen.getByRole("button", { name: "Restore wallet" }));
    expect(await screen.findByText(/"beryl" isn't a recovery phrase word/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Restore wallet" }));
    expect(await screen.findByText(/belongs to a different wallet/)).toBeInTheDocument();
    expect(flowsMock.joinAsDevice).toHaveBeenCalledWith("u1", "phrase", ADDRESSES);
  });
});

describe("wallet screens", () => {
  // Phase UI: each coin is one row that opens its page (Send, Receive and Swap are there and in the shortcuts).
  it("the four assets with balances, each opening its coin page", async () => {
    routes = {};
    const query = { data: { assets: (["ETH", "USDC", "SOL", "BTC"] as const).map((k) => asset(k, k === "BTC" ? { ok: false, formatted: null, error: "Couldn't reach Bitcoin signet. Try again in a minute." } : {})), checkedAt: "" }, isLoading: false, error: null };
    withClient(<InAppWallet assets={query as never} currency="ngn" />);
    for (const k of ["eth", "usdc", "sol", "btc"]) expect(screen.getByRole("link", { name: new RegExp(`Open ${k}:`, "i") })).toHaveAttribute("href", `/wallet/asset/${k}`);
    expect(screen.getByRole("article", { name: /Devnet SOL on Solana devnet/ })).toHaveTextContent("1.5");
    expect(screen.getByText("Couldn't reach Bitcoin signet. Try again in a minute.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Lock/ })).toBeInTheDocument();
  });

  it("receive: QR code, full address with copy, the network in words and the wrong-network warning", async () => {
    routes = {
      "GET /api/beryva/keys/status": { status: status({ unlocked: true, unlock: { expiresAt: new Date(Date.now() + 1e6).toISOString(), idleExpiresAt: "" } }) },
      "GET /api/beryva/keys/assets": { assets: (["ETH", "USDC", "SOL", "BTC"] as const).map((k) => asset(k)) },
    };
    withClient(<ReceiveScreen assetKey="SOL" />);
    expect(await screen.findByRole("img", { name: /QR code of your Devnet SOL address/ })).toBeInTheDocument();
    expect(screen.getByText(ADDRESSES.sol)).toBeInTheDocument();
    expect(screen.getByText("Solana devnet (test network)")).toBeInTheDocument();
    expect(screen.getByText(/Coins sent from Solana mainnet or testnet can be lost/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Copy address/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Solana faucet/ })).toHaveAttribute("href", "https://faucet.solana.com");
  });

  it("receive while locked goes to the lock screen", async () => {
    routes = {
      "GET /api/beryva/keys/status": { status: status() },
      "GET /api/beryva/keys/assets": { __status: 423, error: { message: "BitKorra is locked.", code: "locked" } },
    };
    withClient(<ReceiveScreen assetKey="BTC" />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/wallet/keys/unlock?next=%2Fwallet%2Freceive%2Fbtc"));
  });

  it("security: this device marked, removing a device needs a confirm step", async () => {
    const user = userEvent.setup();
    routes = {
      "GET /api/beryva/keys/status": { status: status({ unlocked: true, unlock: { expiresAt: new Date(Date.now() + 1e6).toISOString(), idleExpiresAt: "" } }) },
      "GET /api/beryva/keys/devices": {
        devices: [
          { deviceId: DEVICE, label: "Chrome on Windows", addedAt: new Date().toISOString(), lastUsedAt: null, pinDisabled: false },
          { deviceId: "22222222-2222-4222-8222-222222222222", label: "Safari on iPhone", addedAt: new Date().toISOString(), lastUsedAt: null, pinDisabled: true },
        ],
      },
      "GET /api/beryva/keys/passkeys": { passkeys: [] },
      "DELETE /api/beryva/keys/devices/": { ok: true },
    };
    withClient(<SecurityScreen userId="u1" />);
    expect(await screen.findByText("This device")).toBeInTheDocument();
    expect(screen.getByText("PIN off")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Show recovery phrase" })).toHaveAttribute("href", "/wallet/keys/phrase");
    const rows = screen.getAllByRole("button", { name: "Remove" });
    await user.click(rows[1]!);
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Its PIN stops working at once");
    await user.click(within(dialog).getByRole("button", { name: "Remove device" }));
    await waitFor(() =>
      expect((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.some(([u, i]) => u === "/api/beryva/keys/devices/22222222-2222-4222-8222-222222222222" && i?.method === "DELETE")).toBe(true)
    );
  });
});
