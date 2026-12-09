import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ToastProvider } from "@/components/ui/toast";
import type { KeyStatusView, SendView, TransferView, WalletAssetView } from "@/types/beryva";

// Phase I-5: the send, review, confirm, history, receipt and chat payment
// screens. The key worker and the lock flows are mocked (their
// cryptography and the server are tested in tests/beryva/*).

const keysMock = vi.hoisted(() => ({ deviceInfo: vi.fn(), wipe: vi.fn() }));
const sendFlowsMock = vi.hoisted(() => ({
  confirmSendWithPin: vi.fn(),
  confirmSendWithPasskey: vi.fn(),
  signAndSubmit: vi.fn(),
  registerBtcChange: vi.fn(),
  enablePasskeyGate: vi.fn(),
}));
vi.mock("@/lib/beryva/keys/key-client", () => ({ keys: keysMock, stopKeyWorker: vi.fn() }));
vi.mock("@/lib/beryva/keys/send-flows", () => sendFlowsMock);
vi.mock("@/lib/beryva/keys/webauthn", () => ({ passkeysSupported: () => true, PasskeyCancelledError: class extends Error {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/wallet" }));

import { SendForm } from "@/components/beryva/send/send-form";
import { SendReview } from "@/components/beryva/send/send-review";
import { SendConfirm } from "@/components/beryva/keys/send-confirm";
import { ReceiptScreen, receiptText } from "@/components/beryva/send/receipt-screen";
import { HistoryScreen } from "@/components/beryva/send/history-screen";
import { PaymentBubble } from "@/components/beryva/payment-bubble";
import { MessageComposer } from "@/components/chat/message-composer";
import { describeNotification } from "@/lib/notifications";
import { buildEvmTransaction, evmIntentHash, serializeUnsignedEvm } from "@/lib/beryva/tx/evm";

const DEVICE = "11111111-1111-4111-8111-111111111111";
const A = { evm: "0x9858EfFD232B4033E47d90003D41EC34EcaEda94", sol: "HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk", btc: "tb1q6rz28mcfaxtmd6v789l9rrlrusdprr9pqcpvkl" };
const OUT = "0x58A57ed9d8d624cBD12e2C467D34787555bB1b25";

function keyStatus(over: Partial<KeyStatusView> = {}): KeyStatusView {
  return {
    opened: true,
    hasWallet: true,
    unlocked: true,
    unlock: { expiresAt: new Date(Date.now() + 600_000).toISOString(), idleExpiresAt: new Date(Date.now() + 300_000).toISOString() },
    addresses: A,
    createdAt: new Date().toISOString(),
    passkeyCount: 1,
    device: { deviceId: DEVICE, label: "Chrome on Windows", status: "active", pinSet: true, pinDisabled: false, lockedUntil: null, attemptsLeft: 10, current: true, gateSet: false },
    btcChangeRegistered: true,
    startOver: null,
    ...over,
  };
}

function sendView(over: Partial<SendView> = {}): SendView {
  return {
    sendId: "a".repeat(24),
    kind: "transfer",
    swap: null,
    call: null,
    status: "draft",
    source: "beryva",
    linkedWalletId: null,
    asset: "ETH",
    symbol: "ETH",
    assetName: "Sepolia ETH",
    network: "Ethereum Sepolia (test network)",
    networkKey: "sepolia",
    from: A.evm,
    to: OUT.toLowerCase(),
    recipient: { userId: "b".repeat(24), name: "Bola Ade", username: "bola", avatarUrl: null },
    amount: "500000000000000000",
    amountFormatted: "0.5",
    fee: { estimated: "210000000000000", max: "420000000000000", estimatedFormatted: "0.00021", maxFormatted: "0.00042", symbol: "ETH", speed: null, rate: null },
    totalFormatted: "0.50042",
    estimatedTime: "about 15 to 30 seconds",
    firstToAddress: true,
    hash: null,
    explorerUrl: null,
    explorerName: "Etherscan (Sepolia)",
    confirmations: 0,
    failure: null,
    chat: null,
    transferId: null,
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    createdAt: new Date().toISOString(),
    broadcastAt: null,
    ...over,
  };
}

const transfer = (over: Partial<TransferView> = {}): TransferView => ({
  transferId: "c".repeat(24),
  kind: "transfer",
  swap: null,
  asset: "SOL",
  symbol: "SOL",
  assetName: "Devnet SOL",
  network: "Solana devnet (test network)",
  direction: "in",
  amount: "250000000",
  amountFormatted: "0.25",
  fee: null,
  feeFormatted: null,
  feeSymbol: "SOL",
  from: "oeYf6KAJkLYhBuR8CiGc6L4D4Xtfepr85fuDgA9kq96",
  to: A.sol,
  counterparty: { userId: "d".repeat(24), name: "Tola", username: "tola", avatarUrl: null },
  status: "pending",
  confirmations: 0,
  failure: null,
  hash: "5sig",
  explorerUrl: "https://explorer.solana.com/tx/5sig?cluster=devnet",
  explorerName: "Solana Explorer (devnet)",
  at: new Date().toISOString(),
  sendId: null,
  source: "beryva",
  ...over,
});

const asset = (key: WalletAssetView["key"]): WalletAssetView => ({
  key,
  symbol: key,
  name: key,
  network: "net",
  address: A.evm,
  explorerUrl: "https://example.test",
  explorerName: "Explorer",
  faucets: [],
  ok: true,
  amount: "1",
  formatted: "1.5",
  error: null,
});

let routes: Record<string, unknown>;
let calls: { key: string; body: unknown }[];
function stubFetch() {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${url}`;
      calls.push({ key, body: init?.body ? JSON.parse(String(init.body)) : null });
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
  calls = [];
  stubFetch();
  for (const m of [...Object.values(keysMock), ...Object.values(sendFlowsMock)]) m.mockReset();
  keysMock.wipe.mockResolvedValue(null);
  keysMock.deviceInfo.mockResolvedValue({ deviceId: DEVICE, signingPublicKey: "x", hasPinSlot: true, hasGateSlot: false, lockProofPublicKey: "02ab" });
  vi.stubGlobal("location", { ...window.location, assign, replace, reload: vi.fn(), pathname: "/wallet/send", href: "http://localhost/wallet/send" });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  assign.mockReset();
  replace.mockReset();
});

describe("the send form", () => {
  const form = (over: Partial<Parameters<typeof SendForm>[0]> = {}) =>
    withClient(
      <SendForm
        initial={null}
        defaults={{ asset: "BTC", toUserId: null, fromWalletId: null }}
        chat={null}
        hasWallet
        assets={[asset("ETH"), asset("USDC"), asset("SOL"), asset("BTC")]}
        linkedWallets={[]}
        onReviewed={vi.fn()}
        {...over}
      />
    );

  it("names the network of an address that belongs to another one, and shows the limits up front", async () => {
    const user = userEvent.setup();
    routes = { "GET /api/beryva/sends/limits": { limits: [{ asset: "BTC", perSend: "0.05", daily: "0.2", usedToday: "0", leftToday: "0.2" }] } };
    form();
    await user.type(screen.getByLabelText("To"), A.evm);
    expect(await screen.findByRole("alert")).toHaveTextContent("That's an Ethereum address, not one for BTC.");
    expect(await screen.findByText(/Up to 0.05 BTC per send and 0.2 BTC a day/)).toBeInTheDocument();
    // Bitcoin fee speeds.
    expect(screen.getByRole("tab", { name: "Fast" })).toBeInTheDocument();
  });

  it("looks up a @username and shows who it is", async () => {
    const user = userEvent.setup();
    routes = { "GET /api/beryva/recipients": { recipient: { userId: "u2", name: "Bola Ade", username: "bola", avatarUrl: null, address: A.btc } } };
    form();
    await user.type(screen.getByLabelText("To"), "@bola");
    expect(await screen.findByText("Bola Ade", {}, { timeout: 3000 })).toBeInTheDocument();
  });

  it("Max sends everything minus the fee; the review request carries the idempotency key", async () => {
    const user = userEvent.setup();
    const onReviewed = vi.fn();
    routes = { "POST /api/beryva/sends": { send: sendView({ asset: "BTC" }), reused: false } };
    form({ onReviewed });
    await user.type(screen.getByLabelText("To"), A.btc);
    await user.click(screen.getByRole("button", { name: "Max" }));
    expect(screen.getByRole("button", { name: "Max" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Review send" }));
    await waitFor(() => expect(onReviewed).toHaveBeenCalled());
    const body = calls.find((c) => c.key === "POST /api/beryva/sends")!.body as Record<string, unknown>;
    expect(body).toMatchObject({ asset: "BTC", amount: "max", to: { kind: "address", value: A.btc }, btcSpeed: "normal" });
    expect(String(body.idempotencyKey)).toMatch(/^[0-9a-f]{32}$/);
  });

  it("shows the server's specific reason next to the amount (balance, gas, limits)", async () => {
    const user = userEvent.setup();
    routes = { "POST /api/beryva/sends": { __status: 422, error: { code: "needs_gas", message: "Sending USDC costs a network fee in Sepolia ETH, up to 0.001 ETH. You have 0 ETH." } } };
    form({ defaults: { asset: "USDC", toUserId: null, fromWalletId: null } });
    await user.type(screen.getByLabelText("To"), OUT);
    await user.type(screen.getByLabelText("Amount (USDC)"), "5");
    await user.click(screen.getByRole("button", { name: "Review send" }));
    expect(await screen.findByText(/costs a network fee in Sepolia ETH/)).toBeInTheDocument();
  });

  it("in a chat: pick a member; someone without a wallet gets an invite instead", async () => {
    const user = userEvent.setup();
    routes = {
      "GET /api/beryva/sends/chat-members": {
        members: [
          { userId: "u2", name: "Bola Ade", username: "bola", avatarUrl: null, hasWallet: true },
          { userId: "u3", name: "Kemi", username: "kemi", avatarUrl: null, hasWallet: false },
        ],
      },
      "POST /api/beryva/payments/invite": { ok: true },
    };
    form({ chat: { groupId: "g".repeat(24) }, defaults: { asset: "SOL", toUserId: null, fromWalletId: null } });
    const kemi = await screen.findByText("Kemi");
    expect(screen.getByText("No BitKorra wallet yet")).toBeInTheDocument();
    await user.click(kemi);
    await user.type(screen.getByLabelText("Amount (SOL)"), "1");
    await user.click(screen.getByRole("button", { name: "Review send" }));
    expect(await screen.findByText("Kemi hasn't set up a BitKorra wallet yet")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Invite them/ }));
    await waitFor(() => expect(calls.some((c) => c.key === "POST /api/beryva/payments/invite")).toBe(true));
  });
});

describe("the review", () => {
  it("shows recipient, network, amount, fee, total and time, warns on a first send, and confirms on the key page", async () => {
    const user = userEvent.setup();
    withClient(<SendReview send={sendView()} onBack={vi.fn()} backHref="/wallet" walletConnectProjectId={null} />);
    expect(screen.getByText("Bola Ade")).toBeInTheDocument();
    expect(screen.getByText(OUT.toLowerCase())).toBeInTheDocument();
    expect(screen.getByText("Ethereum Sepolia (test network)")).toBeInTheDocument();
    expect(screen.getByText(/Up to 0.00042 ETH/)).toBeInTheDocument();
    expect(screen.getByText(/Up to 0.50042 ETH/)).toBeInTheDocument();
    expect(screen.getByText("about 15 to 30 seconds")).toBeInTheDocument();
    expect(screen.getByText("You haven't sent to this address before")).toBeInTheDocument();
    expect(screen.getByText(/Transactions can't be reversed/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Confirm and send" }));
    expect(assign).toHaveBeenCalledWith(`/wallet/keys/send/${"a".repeat(24)}`);
  });

  it("USDC shows the fee in ETH separately", () => {
    withClient(
      <SendReview
        send={sendView({ asset: "USDC", symbol: "USDC", amountFormatted: "25", totalFormatted: null, fee: { ...sendView().fee, symbol: "ETH" } })}
        onBack={vi.fn()}
        backHref="/wallet"
        walletConnectProjectId={null}
      />
    );
    expect(screen.getByText(/25 USDC plus up to 0.00042 ETH for the fee/)).toBeInTheDocument();
  });
});

describe("the confirm key page", () => {
  const unsigned = serializeUnsignedEvm(
    buildEvmTransaction({ asset: "ETH", from: A.evm, to: OUT, amount: 500000000000000000n, nonce: 1, gas: 21_000n, maxFeePerGas: 20_000_000_000n, maxPriorityFeePerGas: 1n })
  );

  it("shows what the wallet will sign (read from the transaction), confirms with the PIN, signs and relays", async () => {
    const user = userEvent.setup();
    routes = {
      "GET /api/beryva/keys/status": { status: keyStatus() },
      "POST /api/beryva/sends/": { send: sendView(), unsigned: { payload: unsigned, intentHash: evmIntentHash(unsigned) }, ownBtc: null },
    };
    sendFlowsMock.confirmSendWithPin.mockResolvedValue({ ok: true });
    sendFlowsMock.signAndSubmit.mockResolvedValue({ send: sendView({ status: "pending", transferId: "t".repeat(24) }) });
    withClient(<SendConfirm userId="u1" sendId={"a".repeat(24)} />);
    expect(await screen.findByText("This is what your BitKorra wallet will sign.")).toBeInTheDocument();
    expect(screen.getByText("0x58A57ed9d8d624cBD12e2C467D34787555bB1b25")).toBeInTheDocument();
    expect(screen.getByText(/Up to 0.00042 ETH/)).toBeInTheDocument();
    // No outside images on key pages: the recipient shows with initials.
    expect(screen.queryByRole("img", { name: "Bola Ade" })).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
    await user.type(screen.getByLabelText("BitKorra PIN"), "482913");
    await user.click(screen.getByRole("button", { name: "Confirm and send" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(`/wallet/tx/${"t".repeat(24)}?sent=1`));
    expect(sendFlowsMock.confirmSendWithPin).toHaveBeenCalledWith(expect.objectContaining({ pin: "482913", sendId: "a".repeat(24), intentHash: evmIntentHash(unsigned) }));
    expect(sendFlowsMock.signAndSubmit).toHaveBeenCalledWith("a".repeat(24), expect.objectContaining({ asset: "ETH", expect: { to: OUT.toLowerCase(), amount: "500000000000000000" } }));
  });

  it("refuses to go on when the transaction doesn't match the review", async () => {
    routes = {
      "GET /api/beryva/keys/status": { status: keyStatus() },
      "POST /api/beryva/sends/": { send: sendView({ amount: "1" }), unsigned: { payload: unsigned, intentHash: evmIntentHash(unsigned) }, ownBtc: null },
    };
    withClient(<SendConfirm userId="u1" sendId={"a".repeat(24)} />);
    expect(await screen.findByText(/doesn't match the send you reviewed/)).toBeInTheDocument();
    expect(screen.queryByLabelText("BitKorra PIN")).toBeNull();
  });

  it("a wrong PIN says nothing was sent and how many tries are left", async () => {
    const user = userEvent.setup();
    routes = {
      "GET /api/beryva/keys/status": { status: keyStatus() },
      "POST /api/beryva/sends/": { send: sendView(), unsigned: { payload: unsigned, intentHash: evmIntentHash(unsigned) }, ownBtc: null },
    };
    sendFlowsMock.confirmSendWithPin.mockResolvedValue({ ok: false, wrongPin: true, device: { ...keyStatus().device!, attemptsLeft: 9 } });
    withClient(<SendConfirm userId="u1" sendId={"a".repeat(24)} />);
    await user.type(await screen.findByLabelText("BitKorra PIN"), "111222");
    await user.click(screen.getByRole("button", { name: "Confirm and send" }));
    expect(await screen.findByText(/Nothing was sent. 9 tries left/)).toBeInTheDocument();
    expect(sendFlowsMock.signAndSubmit).not.toHaveBeenCalled();
  });
});

describe("history and receipts", () => {
  it("lists transfers with direction, amount, who and status; filters by asset and direction", async () => {
    const user = userEvent.setup();
    routes = {
      "GET /api/beryva/keys/status": { status: keyStatus() },
      "GET /api/beryva/history": { items: [transfer(), transfer({ transferId: "e".repeat(24), direction: "out", asset: "BTC", symbol: "BTC", amountFormatted: "0.001", status: "confirmed", confirmations: 3, counterparty: null, to: A.btc })], nextCursor: null, unavailable: ["bitcoin"] },
    };
    withClient(<HistoryScreen />);
    expect(await screen.findByText("From Tola")).toBeInTheDocument();
    expect(screen.getByText("+0.25 SOL")).toBeInTheDocument();
    expect(screen.getByText("−0.001 BTC")).toBeInTheDocument();
    expect(screen.getByText("Couldn't reach Bitcoin signet just now")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "SOL" }));
    await waitFor(() => expect(calls.some((c) => c.key.includes("/api/beryva/history?asset=SOL"))).toBe(true));
    await user.click(screen.getByRole("tab", { name: "Received" }));
    await waitFor(() => expect(calls.some((c) => c.key.includes("asset=SOL&direction=in"))).toBe(true));
  });

  it("the receipt shows everything with the explorer link, and shares a plain text receipt", async () => {
    const user = userEvent.setup();
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, share, clipboard: { writeText: vi.fn() } });
    routes = {
      "GET /api/beryva/keys/status": { status: keyStatus() },
      "GET /api/beryva/history/": { transfer: transfer({ status: "confirmed", confirmations: 32 }) },
    };
    withClient(<ReceiptScreen transferId={"c".repeat(24)} justSent={false} />);
    expect(await screen.findByText("Received")).toBeInTheDocument();
    expect(screen.getByText("Confirmed and final.")).toBeInTheDocument();
    expect(screen.getByText("Tola")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /View transaction on Solana Explorer/ })).toHaveAttribute("href", "https://explorer.solana.com/tx/5sig?cluster=devnet");
    await user.click(screen.getByRole("button", { name: /Share receipt/ }));
    expect(share).toHaveBeenCalledWith(expect.objectContaining({ title: "BitKorra receipt", text: expect.stringContaining("Received 0.25 SOL on Solana devnet") }));
    expect(receiptText(transfer())).toContain("Test network: no real money value.");
  });
});

describe("crypto in chat", () => {
  it("the + menu offers Crypto only where the chat passes it", async () => {
    const user = userEvent.setup();
    const onCrypto = vi.fn();
    const { unmount } = withClient(<MessageComposer chatId="c1" onSend={vi.fn()} uploadContext={{ purpose: "chat_message", targetId: "c1" }} onCrypto={onCrypto} />);
    await user.click(screen.getByRole("button", { name: "Add attachment" }));
    await user.click(screen.getByRole("menuitem", { name: "Crypto" }));
    expect(onCrypto).toHaveBeenCalled();
    unmount();
    withClient(<MessageComposer chatId="c1" onSend={vi.fn()} uploadContext={{ purpose: "chat_message", targetId: "c1" }} />);
    await user.click(screen.getByRole("button", { name: "Add attachment" }));
    expect(screen.queryByRole("menuitem", { name: "Crypto" })).toBeNull();
  });

  it("the payment bubble shows amount, asset and live status, and opens the receipt for the recipient", async () => {
    routes = { "GET /api/beryva/payments/": { payment: { paymentId: "p1", status: "pending", confirmations: 0, isSender: false, isRecipient: true, transferId: "f".repeat(24) } } };
    withClient(<PaymentBubble payment={{ paymentId: "p1", recipientId: "u2", asset: "SOL", amount: "500000000" }} isMine={false} />);
    const link = await screen.findByRole("link", { name: /Sent you 0.5 SOL. pending. Open the receipt/ });
    // Phase S-1 and DEMO: on Beryl the receipt opens in BitKorra, through /api/handoff (a demo account takes its session along).
    expect(link).toHaveAttribute("href", `/api/handoff?next=${encodeURIComponent(`/wallet/tx/${"f".repeat(24)}`)}`);
    expect(within(link).getByText("Pending")).toBeInTheDocument();
    // A realtime "payment:updated" refreshes it.
    routes["GET /api/beryva/payments/"] = { payment: { paymentId: "p1", status: "confirmed", confirmations: 1, isSender: false, isRecipient: true, transferId: "f".repeat(24) } };
    window.dispatchEvent(new CustomEvent("beryva:payment-updated", { detail: { paymentId: "p1" } }));
    expect(await screen.findByText("Confirmed")).toBeInTheDocument();
  });

  it("someone else in a group sees the bubble but no receipt link", async () => {
    routes = { "GET /api/beryva/payments/": { payment: { paymentId: "p2", status: "failed", confirmations: 0, isSender: false, isRecipient: false, transferId: null } } };
    withClient(<PaymentBubble payment={{ paymentId: "p2", recipientId: "u2", asset: "USDC", amount: "2500000" }} isMine={false} />);
    expect(await screen.findByText("Failed")).toBeInTheDocument();
    expect(screen.getByText("Payment of 2.5 USDC")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });
});

describe("payment notifications", () => {
  const base = { notificationId: "n", type: "beryva_payment" as const, read: false, createdAt: new Date().toISOString(), group: null, chatId: null, emoji: null, href: "/wallet/tx/x" };
  it("reads the event from the detail", () => {
    expect(describeNotification({ ...base, actor: null, detail: "sent|0.5|ETH" })).toEqual({ actorName: "BitKorra", action: "You sent 0.5 ETH. It's on its way." });
    expect(describeNotification({ ...base, actor: null, detail: "confirmed|0.5|ETH" }).action).toBe("Your send of 0.5 ETH is confirmed.");
    expect(describeNotification({ ...base, actor: null, detail: "failed|0.5|ETH" }).action).toMatch(/didn't go through/);
    expect(describeNotification({ ...base, actor: { userId: "u", name: "Tola", username: "tola", avatarUrl: null }, detail: "received_from|1|SOL" })).toEqual({
      actorName: "Tola",
      action: "sent you 1 SOL. It's in your BitKorra wallet.",
    });
    expect(describeNotification({ ...base, actor: null, detail: "received|1|SOL" }).action).toBe("You received 1 SOL in your BitKorra wallet.");
  });
});
