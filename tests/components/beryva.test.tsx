import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toHex } from "viem";
import type { ReactNode } from "react";
import { BeryvaUnavailable } from "@/components/beryva/beryva-unavailable";
import { BeryvaWallet } from "@/components/beryva/beryva-wallet";
import { LinkWalletSheet } from "@/components/beryva/link-wallet-sheet";
import { ToastProvider } from "@/components/ui/toast";
import type { BeryvaAccountView, LinkedWalletView } from "@/types/beryva";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/wallet" }));

const ADDRESS = "0x9858EfFD232B4033E47d90003D41EC34EcaEda94";
const opened: BeryvaAccountView = { opened: true, openedAt: new Date().toISOString(), noticeOutdated: false, walletCount: 1 };
const wallet: LinkedWalletView = {
  walletId: "a".repeat(24),
  address: ADDRESS,
  shortAddress: "0x9858…da94",
  nickname: "Savings",
  isMain: true,
  signatureType: "eoa",
  linkedAt: new Date().toISOString(),
  explorerUrl: `https://sepolia.etherscan.io/address/${ADDRESS}`,
};
const balances = {
  items: [
    {
      walletId: wallet.walletId,
      ok: true,
      balances: [
        { key: "ETH", symbol: "ETH", name: "Sepolia ETH", amount: "1500000000000000000", formatted: "1.5" },
        { key: "USDC", symbol: "USDC", name: "Test USDC", amount: "25000000", formatted: "25" },
      ],
      error: null,
    },
  ],
  checkedAt: new Date().toISOString(),
};

// Phase I-4: no in-app wallet yet, unless a test says otherwise.
const NO_IN_APP_WALLET = {
  status: { opened: true, hasWallet: false, unlocked: false, unlock: null, addresses: null, createdAt: null, passkeyCount: 0, device: null, startOver: null },
};

let fetchMock: ReturnType<typeof vi.fn>;
function stubFetch(given: Record<string, unknown | ((body: unknown) => { status?: number; body: unknown })>) {
  const routes: typeof given = { "GET /api/beryva/keys/status": NO_IN_APP_WALLET, ...given };
  fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${url}`;
    const route = routes[key];
    const out = typeof route === "function" ? route(init?.body ? JSON.parse(String(init.body)) : undefined) : { body: route ?? { ok: true } };
    const status = out.status ?? 200;
    return { ok: status < 400, status, json: async () => out.body };
  });
  vi.stubGlobal("fetch", fetchMock);
}
const bodyOf = (method: string, url: string) => {
  const call = fetchMock.mock.calls.find(([u, init]) => u === url && (init?.method ?? "GET") === method);
  return call ? JSON.parse(String(call[1].body)) : undefined;
};
const calls = (method: string, url: string) => fetchMock.mock.calls.filter(([u, init]) => u === url && (init?.method ?? "GET") === method).length;

const withClient = (node: ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider>{node}</ToastProvider>
    </QueryClientProvider>
  );

/** A browser wallet announced through EIP-6963. */
function installWallet(request: (args: { method: string; params?: unknown[] }) => Promise<unknown>) {
  const provider = { request: vi.fn(request) };
  const announce = () =>
    window.dispatchEvent(
      new CustomEvent("eip6963:announceProvider", { detail: { info: { uuid: "u-1", name: "MetaMask", rdns: "io.metamask", icon: "data:," }, provider } })
    );
  window.addEventListener("eip6963:requestProvider", announce);
  return { provider, remove: () => window.removeEventListener("eip6963:requestProvider", announce) };
}

beforeEach(() => stubFetch({}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("BitKorra switched off", () => {
  it("says it isn't available and shows nothing else: no balances, no actions", () => {
    const { container } = render(<BeryvaUnavailable />);
    expect(screen.getByRole("heading", { level: 1, name: "Wallet" })).toBeInTheDocument();
    expect(screen.getByText("BitKorra isn't available right now. Check back later.")).toBeInTheDocument();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(container.textContent).not.toMatch(/\d/);
  });
});

describe("Open your BitKorra wallet", () => {
  it("explains the test network, never asks for keys, and opens only after agreeing", async () => {
    const user = userEvent.setup();
    stubFetch({
      "GET /api/beryva/account": { account: { opened: false, openedAt: null, noticeOutdated: false, walletCount: 0 } },
      "POST /api/beryva/account/open": { account: opened },
      "GET /api/beryva/wallets": { wallets: [] },
    });
    withClient(<BeryvaWallet walletConnectProjectId={null} />);
    expect(await screen.findByRole("heading", { level: 1, name: "Open your BitKorra wallet" })).toBeInTheDocument();
    expect(screen.getByText("Test network")).toBeInTheDocument();
    expect(screen.getByText(/Nothing here has real money value/)).toBeInTheDocument();
    expect(screen.getByText(/BitKorra will never ask for your recovery phrase or private key/)).toBeInTheDocument();

    const open = screen.getByRole("button", { name: "Open BitKorra" });
    expect(open).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: /I understand BitKorra uses test networks/ }));
    await user.click(open);
    await waitFor(() => expect(bodyOf("POST", "/api/beryva/account/open")).toEqual({ agree: true }));
    expect(await screen.findByRole("heading", { level: 1, name: "BitKorra wallet" })).toBeInTheDocument();
  });
});

describe("Wallet screen", () => {
  it("empty: test network badge (the full notice lives on the landing page, Receive and the send review), faucet links, and Link a wallet", async () => {
    stubFetch({ "GET /api/beryva/account": { account: opened }, "GET /api/beryva/wallets": { wallets: [] } });
    withClient(<BeryvaWallet walletConnectProjectId={null} />);
    expect(await screen.findByText("No wallets linked yet")).toBeInTheDocument();
    expect(screen.getByText("Test network")).toBeInTheDocument();
    expect(screen.queryByText("Test networks only")).toBeNull();
    // Phase I-4: before the in-app wallet exists, the screen offers to create it (the one orange action).
    expect(screen.getByRole("link", { name: "Create wallet" })).toHaveAttribute("href", "/wallet/keys/setup");
    expect(screen.getByRole("link", { name: /Google Cloud Sepolia faucet/ })).toHaveAttribute(
      "href",
      "https://cloud.google.com/application/web3/faucet/ethereum/sepolia"
    );
    expect(screen.getByRole("link", { name: /Circle USDC faucet/ })).toHaveAttribute("href", "https://faucet.circle.com");
    for (const link of screen.getAllByRole("link").filter((l) => l.getAttribute("target") === "_blank")) expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getAllByRole("button", { name: "Link a wallet" })).toHaveLength(1); // one primary action
    expect(calls("GET", "/api/beryva/wallets/balances")).toBe(0); // nothing to read
  });

  it("a linked wallet: nickname, main, short address with copy, balances, explorer link; unlink asks first", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    stubFetch({
      "GET /api/beryva/account": { account: opened },
      "GET /api/beryva/wallets": { wallets: [wallet] },
      "GET /api/beryva/wallets/balances": balances,
      [`DELETE /api/beryva/wallets/${wallet.walletId}`]: { ok: true },
    });
    withClient(<BeryvaWallet walletConnectProjectId={null} />);
    const card = await screen.findByRole("article", { name: /Savings/ });
    expect(within(card).getByText("Main")).toBeInTheDocument();
    expect(within(card).getByText("0x9858…da94")).toBeInTheDocument();
    expect(await within(card).findByText("1.5")).toBeInTheDocument();
    expect(within(card).getByText("Sepolia ETH")).toBeInTheDocument();
    expect(within(card).getByText("25")).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: /View on Etherscan/ })).toHaveAttribute("href", wallet.explorerUrl);
    expect(screen.getByText("1 of 5")).toBeInTheDocument();

    await user.click(within(card).getByRole("button", { name: `Copy address ${ADDRESS}` }));
    expect(writeText).toHaveBeenCalledWith(ADDRESS);
    expect(within(card).getByRole("button", { name: "Copied" })).toBeInTheDocument();

    await user.click(within(card).getByRole("button", { name: "Options for Savings" }));
    await user.click(screen.getByRole("menuitem", { name: "Unlink wallet" }));
    const confirm = screen.getByRole("alertdialog", { name: "Unlink Savings?" });
    expect(within(confirm).getByText(new RegExp(ADDRESS))).toBeInTheDocument();
    expect(calls("DELETE", `/api/beryva/wallets/${wallet.walletId}`)).toBe(0);
    await user.click(within(confirm).getByRole("button", { name: "Unlink wallet" }));
    await waitFor(() => expect(calls("DELETE", `/api/beryva/wallets/${wallet.walletId}`)).toBe(1));
  });

  it("balances that can't be read say so clearly; Refresh and pull to refresh read again", async () => {
    const user = userEvent.setup();
    stubFetch({
      "GET /api/beryva/account": { account: opened },
      "GET /api/beryva/wallets": { wallets: [wallet] },
      "GET /api/beryva/wallets/balances": () => ({
        status: 503,
        body: { error: { message: "Couldn't reach the Sepolia network. Try again in a minute.", code: "chain_unavailable" } },
      }),
    });
    withClient(<BeryvaWallet walletConnectProjectId={null} />);
    expect(await screen.findByText("Couldn't reach the Sepolia network. Try again in a minute.")).toBeInTheDocument();
    const before = calls("GET", "/api/beryva/wallets/balances");
    await user.click(screen.getByRole("button", { name: "Refresh balances" }));
    await waitFor(() => expect(calls("GET", "/api/beryva/wallets/balances")).toBe(before + 1));

    // Pull down from the top of the page.
    const touch = (type: string, y: number) => {
      const e = new Event(type) as Event & { touches: { clientY: number }[] };
      Object.defineProperty(e, "touches", { value: type === "touchend" ? [] : [{ clientY: y }] });
      window.dispatchEvent(e);
    };
    act(() => {
      touch("touchstart", 100);
      touch("touchmove", 400);
      touch("touchend", 400);
    });
    await waitFor(() => expect(calls("GET", "/api/beryva/wallets/balances")).toBe(before + 2));
  });
});

describe("Link a wallet", () => {
  it("connects a browser wallet, signs Beryl's message with personal_sign, and links it", async () => {
    const user = userEvent.setup();
    const message = "beryl.example wants you to sign in with your Ethereum account:\n" + ADDRESS;
    stubFetch({
      "POST /api/beryva/wallets/nonce": { message, expiresAt: new Date().toISOString() },
      "POST /api/beryva/wallets": { wallet, alreadyLinked: false },
    });
    const installed = installWallet(async ({ method }) => (method === "eth_requestAccounts" ? [ADDRESS] : "0xsigned"));
    const onLinked = vi.fn();
    withClient(<LinkWalletSheet onClose={() => {}} onLinked={onLinked} walletConnectProjectId={null} />);

    expect(screen.getByText(/Phone wallets aren't set up here yet/)).toBeInTheDocument();
    expect(screen.getByText(/BitKorra will never ask for your recovery phrase or private key/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/recovery phrase|private key|seed/i)).not.toBeInTheDocument(); // never asks for them

    await user.type(screen.getByLabelText("Nickname (optional)"), "Savings");
    await user.click(await screen.findByRole("button", { name: "MetaMask" }));
    await waitFor(() => expect(onLinked).toHaveBeenCalledWith(wallet, false));
    expect(installed.provider.request).toHaveBeenCalledWith({ method: "eth_requestAccounts" });
    expect(installed.provider.request).toHaveBeenCalledWith({ method: "personal_sign", params: [toHex(message), ADDRESS] });
    expect(installed.provider.request.mock.calls.map(([a]) => a.method)).toEqual(["eth_requestAccounts", "personal_sign"]); // nothing that could move money
    expect(bodyOf("POST", "/api/beryva/wallets/nonce")).toEqual({ address: ADDRESS });
    expect(bodyOf("POST", "/api/beryva/wallets")).toEqual({ message, signature: "0xsigned", nickname: "Savings" });
    installed.remove();
  });

  it("cancelling in the wallet, or a server refusal, shows a clear message and links nothing", async () => {
    const user = userEvent.setup();
    stubFetch({
      "POST /api/beryva/wallets/nonce": { message: "msg", expiresAt: new Date().toISOString() },
      "POST /api/beryva/wallets": () => ({
        status: 409,
        body: { error: { message: "This wallet is already linked to another Beryl account.", code: "linked_elsewhere" } },
      }),
    });
    let cancel = true;
    const installed = installWallet(async ({ method }) => {
      if (method === "eth_requestAccounts") return [ADDRESS];
      if (cancel) throw Object.assign(new Error("User rejected the request."), { code: 4001 });
      return "0xsigned";
    });
    const onLinked = vi.fn();
    withClient(<LinkWalletSheet onClose={() => {}} onLinked={onLinked} walletConnectProjectId="project" />);
    expect(screen.getByRole("button", { name: /Connect with WalletConnect/ })).toBeInTheDocument();

    await user.click(await screen.findByRole("button", { name: "MetaMask" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("You cancelled in your wallet. Nothing was linked.");
    expect(calls("POST", "/api/beryva/wallets")).toBe(0);

    cancel = false;
    await user.click(screen.getByRole("button", { name: "MetaMask" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("This wallet is already linked to another Beryl account."));
    expect(onLinked).not.toHaveBeenCalled();
    installed.remove();
  });

  it("falls back to window.ethereum for older wallets", async () => {
    const legacy = { request: vi.fn() };
    (window as unknown as { ethereum?: unknown }).ethereum = legacy;
    withClient(<LinkWalletSheet onClose={() => {}} onLinked={() => {}} walletConnectProjectId={null} />);
    expect(await screen.findByRole("button", { name: "Browser wallet" })).toBeInTheDocument();
    delete (window as unknown as { ethereum?: unknown }).ethereum;
    fireEvent.keyDown(document, { key: "Escape" });
  });
});
