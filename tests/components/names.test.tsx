import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ToastProvider } from "@/components/ui/toast";
import type { KeyStatusView, SendView } from "@/types/beryva";

// Phase W-1: Wallet → Names, name steps on the confirm key page, Settings →
// Sign-in and wallet sign-in on the login page. The key worker and lock
// flows are mocked (the cryptography and the server are tested in
// tests/beryva/names.test.ts and tests/wallet-auth.service.test.ts).

const keysMock = vi.hoisted(() => ({ deviceInfo: vi.fn(), wipe: vi.fn() }));
const sendFlowsMock = vi.hoisted(() => ({
  confirmSendWithPin: vi.fn(),
  confirmSendWithPasskey: vi.fn(),
  signAndSubmit: vi.fn(),
  registerBtcChange: vi.fn(),
  enablePasskeyGate: vi.fn(),
}));
const push = vi.hoisted(() => vi.fn());
vi.mock("@/lib/beryva/keys/key-client", () => ({ keys: keysMock, stopKeyWorker: vi.fn() }));
vi.mock("@/lib/beryva/keys/send-flows", () => sendFlowsMock);
vi.mock("@/lib/beryva/keys/webauthn", () => ({ passkeysSupported: () => true, PasskeyCancelledError: class extends Error {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => "/wallet/names", useSearchParams: () => new URLSearchParams() }));

import { NamesScreen } from "@/components/beryva/names/names-screen";
import { SendConfirm } from "@/components/beryva/keys/send-confirm";
import { SignInSettings } from "@/components/settings/sign-in-settings";
import LoginPage from "@/app/(auth)/login/page";
import { buildNameMessage } from "@/lib/beryva/names/tx";
import { encodeSolMessage, solIntentHash } from "@/lib/beryva/tx/sol";
import { NAMES_PROGRAM_ID } from "@/lib/beryva/names/config";
import { fullName } from "@/lib/beryva/names/rules";
import { APP_BRAND, BRAND } from "@/lib/brand";

const DEVICE = "11111111-1111-4111-8111-111111111111";
const SOL = "oeYf6KAJkLYhBuR8CiGc6L4D4Xtfepr85fuDgA9kq96";
const OTHER = "BLeUXTx9thHGT7VJUtF9vHEmfMDgW1nnKZ9UVer2CoLX";

function keyStatus(): KeyStatusView {
  return {
    opened: true,
    hasWallet: true,
    unlocked: true,
    unlock: { expiresAt: new Date(Date.now() + 600_000).toISOString(), idleExpiresAt: new Date(Date.now() + 300_000).toISOString() },
    addresses: { evm: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266", sol: SOL, btc: "tb1qquv9lg5g2r4jkr0ahun0ddfg5xntxjelvmc7t8" },
    createdAt: new Date().toISOString(),
    passkeyCount: 0,
    device: { deviceId: DEVICE, label: "Chrome on Windows", status: "active", pinSet: true, pinDisabled: false, lockedUntil: null, attemptsLeft: 10, current: true, gateSet: false },
    btcChangeRegistered: true,
    startOver: null,
  } as KeyStatusView;
}

const EMPTY = { evm: null, sol: null, btc: null, avatar: null };
const mine = (over: { needsFaucet?: boolean; names?: unknown[] } = {}) => ({
  wallets: [{ address: SOL, source: "beryva", primary: "ada", lamports: "9000000", needsFaucet: over.needsFaucet ?? false }],
  names: over.names ?? [{ name: "ada", owner: SOL, records: EMPTY, registeredAt: 1, updatedAt: 1, primaryOf: SOL }],
});

function nameSend(over: Partial<SendView> = {}): SendView {
  return {
    sendId: "a".repeat(24),
    kind: "name",
    swap: null,
    names: { action: "register", name: "bob", owner: SOL, newOwner: null, records: null, withPrimary: false },
    call: null,
    status: "draft",
    source: "beryva",
    linkedWalletId: null,
    asset: "SOL",
    symbol: "SOL",
    assetName: "Devnet SOL",
    network: "Solana devnet (test network)",
    networkKey: "solana-devnet",
    from: SOL,
    to: NAMES_PROGRAM_ID,
    recipient: null,
    amount: "0",
    amountFormatted: "0",
    fee: { estimated: "5000", max: "5000", estimatedFormatted: "0.000005", maxFormatted: "0.000005", symbol: "SOL", speed: null, rate: null },
    totalFormatted: null,
    estimatedTime: "a few seconds",
    firstToAddress: false,
    hash: null,
    explorerUrl: null,
    explorerName: "Solana Explorer",
    confirmations: 0,
    failure: null,
    chat: null,
    transferId: null,
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    createdAt: new Date().toISOString(),
    broadcastAt: null,
    ...over,
  } as SendView;
}

let routes: [string, unknown][];
let calls: { key: string; body: unknown }[];
const assign = vi.fn();
const replace = vi.fn();

beforeEach(() => {
  routes = [];
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${url}`;
      calls.push({ key, body: init?.body ? JSON.parse(String(init.body)) : null });
      const hit = routes.find(([k]) => key.startsWith(k));
      const out = (hit?.[1] ?? { ok: true }) as unknown;
      const isError = typeof out === "object" && out !== null && "__status" in (out as object);
      return { ok: !isError, status: isError ? (out as { __status: number }).__status : 200, json: async () => out };
    })
  );
  for (const m of [...Object.values(keysMock), ...Object.values(sendFlowsMock)]) m.mockReset();
  keysMock.wipe.mockResolvedValue(null);
  keysMock.deviceInfo.mockResolvedValue({ deviceId: DEVICE, signingPublicKey: "x", hasPinSlot: true, hasGateSlot: false, lockProofPublicKey: "02ab" });
  vi.stubGlobal("location", { ...window.location, assign, replace, reload: vi.fn(), pathname: "/wallet/names", href: "http://localhost/wallet/names", search: "" });
  assign.mockReset();
  replace.mockReset();
  push.mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const withClient = (node: ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider>{node}</ToastProvider>
    </QueryClientProvider>
  );

describe("Wallet → Names", () => {
  it("lists the person's names with their primary, and claims a free name with the BitKorra wallet on the key page", async () => {
    const user = userEvent.setup();
    routes = [
      ["GET /api/beryva/keys/status", { status: keyStatus() }],
      ["GET /api/beryva/names/mine", mine()],
      ["GET /api/beryva/names/lookup?name=bob", { lookup: { status: "free", name: "bob" } }],
      ["POST /api/beryva/names/actions", { send: { sendId: "b".repeat(24) } }],
    ];
    withClient(<NamesScreen stepId={null} />);
    expect(await screen.findByText(fullName("ada"))).toBeInTheDocument();
    expect(screen.getByText("Primary")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Find a name"), "Bob");
    expect(await screen.findByText(`${fullName("bob")} is free.`)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: `Claim ${fullName("bob")}` }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(`/wallet/keys/send/${"b".repeat(24)}`));
    const sent = calls.find((c) => c.key === "POST /api/beryva/names/actions")!.body as Record<string, unknown>;
    expect(sent).toMatchObject({ action: "register", name: "bob", wallet: "beryva" });
    expect(sent.idempotencyKey).toMatch(/^[0-9a-f]{32}$/);
  });

  it("says when a name is reserved or badly formed, without asking the server", async () => {
    const user = userEvent.setup();
    routes = [
      ["GET /api/beryva/keys/status", { status: keyStatus() }],
      ["GET /api/beryva/names/mine", mine({ names: [] })],
    ];
    withClient(<NamesScreen stepId={null} />);
    expect(await screen.findByText("You don't have a name yet.")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Find a name"), "support");
    expect(await screen.findByText("That name is reserved.")).toBeInTheDocument();
    await user.clear(screen.getByLabelText("Find a name"));
    await user.type(screen.getByLabelText("Find a name"), "-ab");
    expect(await screen.findByText("A name can't start or end with a hyphen.")).toBeInTheDocument();
    expect(calls.some((c) => c.key.startsWith("GET /api/beryva/names/lookup"))).toBe(false);
  });

  it("shows the faucet when the wallet can't pay for a name", async () => {
    routes = [
      ["GET /api/beryva/keys/status", { status: keyStatus() }],
      ["GET /api/beryva/names/mine", mine({ needsFaucet: true })],
    ];
    withClient(<NamesScreen stepId={null} />);
    expect(await screen.findByText("Not enough devnet SOL")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Solana faucet/ })).toHaveAttribute("href", "https://faucet.solana.com");
  });

  it("release and transfer ask first", async () => {
    const user = userEvent.setup();
    routes = [
      ["GET /api/beryva/keys/status", { status: keyStatus() }],
      ["GET /api/beryva/names/mine", mine()],
      ["POST /api/beryva/names/actions", { send: { sendId: "c".repeat(24) } }],
    ];
    withClient(<NamesScreen stepId={null} />);
    await user.click(await screen.findByRole("button", { name: "Release" }));
    expect(screen.getByText(`Release ${fullName("ada")}?`)).toBeInTheDocument();
    expect(calls.some((c) => c.key === "POST /api/beryva/names/actions")).toBe(false);
    await user.click(screen.getByRole("button", { name: `Release ${fullName("ada")}` }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(`/wallet/keys/send/${"c".repeat(24)}`));
    await user.click(screen.getByRole("button", { name: "Transfer" }));
    expect(screen.getByText("Transfer for good")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: `Transfer ${fullName("ada")}` })).toBeDisabled();
  });

  it("goes to unlock when BitKorra is locked", async () => {
    routes = [
      ["GET /api/beryva/keys/status", { status: { ...keyStatus(), unlocked: false, unlock: null } }],
      ["GET /api/beryva/names/mine", { __status: 423, error: { message: "BitKorra is locked.", code: "locked" } }],
    ];
    withClient(<NamesScreen stepId={null} />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith(expect.stringContaining("/wallet/keys/unlock")));
  });
});

describe("name steps on the confirm key page", () => {
  const LIFE = { blockhash: "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N", lastValidBlockHeight: 250n };

  it("shows the claim read from the transaction, and the worker gets the name intent", async () => {
    const user = userEvent.setup();
    const m = await buildNameMessage({ action: "register", name: "bob", owner: SOL }, LIFE);
    routes = [
      ["GET /api/beryva/keys/status", { status: keyStatus() }],
      ["POST /api/beryva/sends/", { send: nameSend(), unsigned: { payload: encodeSolMessage(m), intentHash: solIntentHash(m) }, ownBtc: null }],
    ];
    sendFlowsMock.confirmSendWithPin.mockResolvedValue({ ok: true });
    sendFlowsMock.signAndSubmit.mockResolvedValue({ send: nameSend({ status: "pending" }) });
    withClient(<SendConfirm userId="u1" sendId={"a".repeat(24)} />);
    expect(await screen.findByText(fullName("bob"))).toBeInTheDocument();
    expect(screen.getByText("Claim")).toBeInTheDocument();
    expect(screen.getByText(/locks a little test SOL as rent/)).toBeInTheDocument();
    await user.type(screen.getByLabelText("BitKorra PIN"), "482913");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(`/wallet/names?step=${"a".repeat(24)}`));
    expect(sendFlowsMock.signAndSubmit).toHaveBeenCalledWith(
      "a".repeat(24),
      expect.objectContaining({ asset: "SOL", expect: expect.objectContaining({ kind: "name", amount: "0", name: expect.objectContaining({ action: "register", name: "bob", owner: SOL }) }) })
    );
  });

  it("refuses a transaction that isn't the reviewed action", async () => {
    const m = await buildNameMessage({ action: "transfer_name", name: "bob", owner: SOL, newOwner: OTHER }, LIFE);
    routes = [
      ["GET /api/beryva/keys/status", { status: keyStatus() }],
      ["POST /api/beryva/sends/", { send: nameSend(), unsigned: { payload: encodeSolMessage(m), intentHash: solIntentHash(m) }, ownBtc: null }],
    ];
    withClient(<SendConfirm userId="u1" sendId={"a".repeat(24)} />);
    expect(await screen.findByText(/isn't one BitKorra can show you clearly/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Names" })).toHaveAttribute("href", "/wallet/names");
    expect(sendFlowsMock.signAndSubmit).not.toHaveBeenCalled();
  });
});

describe("Settings → Sign-in", () => {
  it("a wallet-only account is warned, can add an email, and can't remove its only wallet", async () => {
    const user = userEvent.setup();
    routes = [
      ["GET /api/settings/sign-in", { email: null, wallets: [{ walletId: "w1", chain: "solana", address: SOL, addedAt: new Date().toISOString(), lastUsedAt: null }] }],
      ["POST /api/settings/sign-in/email/code", { sent: true }],
    ];
    withClient(<SignInSettings />);
    expect(await screen.findByText("No email on this account")).toBeInTheDocument();
    expect(screen.getByText(/can only be recovered with that wallet/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove" })).toBeDisabled();
    await user.type(screen.getByLabelText("Add an email"), "me@example.test");
    await user.click(screen.getByRole("button", { name: "Send code" }));
    expect(await screen.findByLabelText(/The 6-digit code sent to me@example.test/)).toBeInTheDocument();
  });

  it("removing a wallet asks first", async () => {
    const user = userEvent.setup();
    routes = [["GET /api/settings/sign-in", { email: "me@example.test", wallets: [{ walletId: "w1", chain: "ethereum", address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266", addedAt: new Date().toISOString(), lastUsedAt: null }] }]];
    withClient(<SignInSettings />);
    await user.click(await screen.findByRole("button", { name: "Remove" }));
    expect(screen.getByText(/won't be able to sign you in any more/)).toBeInTheDocument();
    expect(calls.some((c) => c.key.startsWith("DELETE"))).toBe(false);
    await user.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(calls.some((c) => c.key === "DELETE /api/settings/sign-in/wallets/w1")).toBe(true));
  });
});

/** Phase S-1: Beryl opens on email (wallet one tap away); BitKorra opens on the wallet step. */
async function openWalletStep(user: ReturnType<typeof userEvent.setup>) {
  if (APP_BRAND === "beryl") await user.click(screen.getByRole("button", { name: "Sign in with a wallet" }));
  else expect(screen.queryByLabelText("Email address")).toBeNull();
}

describe("signing in with a wallet", () => {
  it("offers wallet sign-in next to email, and says what to install when there's no wallet", async () => {
    const user = userEvent.setup();
    withClient(<LoginPage />);
    await openWalletStep(user);
    expect(await screen.findByText(/No wallet found in this browser/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Use email instead" }));
    expect(screen.getByLabelText("Email address")).toBeInTheDocument();
  });

  it("signs in with a Solana wallet found through the Wallet Standard", async () => {
    const user = userEvent.setup();
    const signMessage = vi.fn(async () => [{ signedMessage: new Uint8Array(), signature: new Uint8Array(64).fill(7) }]);
    const wallet = {
      name: "Phantom",
      chains: ["solana:devnet"],
      accounts: [],
      features: {
        "standard:connect": { connect: async () => ({ accounts: [{ address: SOL, publicKey: new Uint8Array(32), chains: ["solana:devnet"] }] }) },
        "solana:signMessage": { signMessage },
      },
    };
    const onReady = (e: Event) => (e as CustomEvent<{ register: (w: unknown) => void }>).detail.register(wallet);
    window.addEventListener("wallet-standard:app-ready", onReady);
    routes = [
      ["POST /api/auth/wallet/message", { message: "beryl.example wants you to sign in with your Solana account:" }],
      ["POST /api/auth/wallet/verify", { newUser: false }],
    ];
    withClient(<LoginPage />);
    await openWalletStep(user);
    await user.click(await screen.findByRole("button", { name: /Phantom/ }));
    await waitFor(() => expect(push).toHaveBeenCalledWith(BRAND.homePath));
    expect(calls.find((c) => c.key === "POST /api/auth/wallet/message")!.body).toEqual({ chain: "solana", address: SOL });
    expect(calls.find((c) => c.key === "POST /api/auth/wallet/verify")!.body).toMatchObject({ chain: "solana", signature: Buffer.from(new Uint8Array(64).fill(7)).toString("base64") });
    window.removeEventListener("wallet-standard:app-ready", onReady);
  });

  it("a new wallet goes on to the profile, with the recovery warning", async () => {
    const user = userEvent.setup();
    const wallet = {
      name: "Phantom",
      chains: ["solana:devnet"],
      accounts: [],
      features: {
        "standard:connect": { connect: async () => ({ accounts: [{ address: SOL, publicKey: new Uint8Array(32), chains: ["solana:devnet"] }] }) },
        "solana:signMessage": { signMessage: async () => [{ signedMessage: new Uint8Array(), signature: new Uint8Array(64) }] },
      },
    };
    const onReady = (e: Event) => (e as CustomEvent<{ register: (w: unknown) => void }>).detail.register(wallet);
    window.addEventListener("wallet-standard:app-ready", onReady);
    routes = [
      ["POST /api/auth/wallet/message", { message: "m" }],
      ["POST /api/auth/wallet/verify", { newUser: true }],
    ];
    withClient(<LoginPage />);
    await openWalletStep(user);
    await user.click(await screen.findByRole("button", { name: /Phantom/ }));
    expect(await screen.findByText("Only your wallet can get you back in")).toBeInTheDocument();
    expect(screen.getByLabelText("Your name")).toBeInTheDocument();
    window.removeEventListener("wallet-standard:app-ready", onReady);
  });
});
