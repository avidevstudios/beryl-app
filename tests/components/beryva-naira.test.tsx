import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ToastProvider } from "@/components/ui/toast";
import type { KeyStatusView } from "@/types/beryva";
import type { NairaOpView, NairaSummaryView, TradeQuoteView } from "@/types/beryva-naira";

// Phase I-7: the naira screens: the home (Sandbox and Simulated labels,
// account number, limits, simulated deposits), sending to a user and to a
// bank, buying and selling with the quote timer, the naira key page, naira
// rows in the shared history, and the copy rules.

const keysMock = vi.hoisted(() => ({ deviceInfo: vi.fn(), wipe: vi.fn() }));
const sendFlowsMock = vi.hoisted(() => ({ confirmSendWithPin: vi.fn(), confirmSendWithPasskey: vi.fn(), signAndSubmit: vi.fn(), registerBtcChange: vi.fn(), enablePasskeyGate: vi.fn() }));
vi.mock("@/lib/beryva/keys/key-client", () => ({ keys: keysMock, stopKeyWorker: vi.fn() }));
vi.mock("@/lib/beryva/keys/send-flows", () => sendFlowsMock);
vi.mock("@/lib/beryva/keys/webauthn", () => ({ passkeysSupported: () => false, PasskeyCancelledError: class extends Error {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/wallet/naira" }));

import { NairaHome } from "@/components/beryva/naira/naira-home";
import { SendNairaScreen } from "@/components/beryva/naira/send-naira-screen";
import { TradeScreen } from "@/components/beryva/naira/trade-screen";
import { NairaConfirm } from "@/components/beryva/keys/naira-confirm";
import { TransferRow } from "@/components/beryva/send/history-screen";
import { describeNotification } from "@/lib/notifications";

const DEVICE = "11111111-1111-4111-8111-111111111111";
const USER = "a".repeat(24);
const OP = "b".repeat(24);

function keyStatus(): KeyStatusView {
  return {
    opened: true,
    hasWallet: true,
    unlocked: true,
    unlock: { expiresAt: new Date(Date.now() + 600_000).toISOString(), idleExpiresAt: new Date(Date.now() + 300_000).toISOString() },
    addresses: { evm: "0x9858EfFD232B4033E47d90003D41EC34EcaEda94", sol: "HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk", btc: "tb1q6rz28mcfaxtmd6v789l9rrlrusdprr9pqcpvkl" },
    createdAt: new Date().toISOString(),
    passkeyCount: 0,
    device: { deviceId: DEVICE, label: "Chrome on Windows", status: "active", pinSet: true, pinDisabled: false, lockedUntil: null, attemptsLeft: 10, current: true, gateSet: false },
    btcChangeRegistered: true,
    startOver: null,
  };
}

const LIMITS = {
  0: { maxBalance: 0, perTransfer: 0, dailyOut: 0, trade: null },
  1: { maxBalance: 30_000_000, perTransfer: 5_000_000, dailyOut: 5_000_000, trade: null },
  2: { maxBalance: 500_000_000, perTransfer: 50_000_000, dailyOut: 100_000_000, trade: { perOrder: 50_000_000, daily: 100_000_000 } },
  3: { maxBalance: null, perTransfer: 200_000_000, dailyOut: 500_000_000, trade: { perOrder: 200_000_000, daily: 500_000_000 } },
} as const;

const sim = { name: "simulated", label: "BitKorra simulator", mode: "simulated" as const };
function summary(over: Partial<NairaSummaryView> = {}, tier: 0 | 1 | 2 | 3 = 1): NairaSummaryView {
  return {
    balance: 1_250_000,
    account: { bankName: "BitKorra Simulated Bank", accountNumber: "9912345678", accountName: "ADA OBI" },
    kyc: { tier, phoneVerified: tier >= 1, tier2: null, tier3: null, tier3Review: null, limits: LIMITS, provider: sim },
    limits: LIMITS[tier],
    usedToday: { out: 1_000_000, trade: 0 },
    modes: { accounts: sim, kyc: sim, desk: sim },
    payoutsReady: true,
    tradeReady: true,
    canSimulateDeposit: true,
    recent: [],
    ...over,
  };
}

function op(over: Partial<NairaOpView> = {}): NairaOpView {
  return {
    opId: OP,
    kind: "transfer",
    direction: "out",
    status: "draft",
    title: "To Bola",
    amount: 500_000,
    amountFormatted: "₦5,000",
    fee: 0,
    feeFormatted: "₦0",
    total: 500_000,
    totalFormatted: "₦5,000",
    counterparty: { userId: "c".repeat(24), name: "Bola Ade", username: "bola", avatarUrl: null },
    bank: null,
    deposit: null,
    trade: null,
    note: null,
    failure: null,
    provider: "simulated",
    reference: OP,
    intentHash: `0x${"1".repeat(64)}`,
    createdAt: new Date().toISOString(),
    completedAt: null,
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    ...over,
  };
}

let routes: [string, unknown][] = [];
let calls: { key: string; body: unknown }[] = [];
function stubFetch() {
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
  routes = [["GET /api/beryva/keys/status", { status: keyStatus() }]];
  calls = [];
  stubFetch();
  keysMock.deviceInfo.mockResolvedValue({ deviceId: DEVICE, signingPublicKey: "x", hasPinSlot: true, hasGateSlot: false, lockProofPublicKey: "y" });
  keysMock.wipe.mockResolvedValue(undefined);
  vi.stubGlobal("location", { ...window.location, assign, replace, reload: vi.fn(), pathname: "/wallet/keys/naira/x", href: "http://localhost/wallet/keys/naira/x" });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  assign.mockReset();
  replace.mockReset();
  sendFlowsMock.confirmSendWithPin.mockReset();
});

describe("the naira home", () => {
  it("says what each part runs on, shows the balance, the account number, the tier and what's left today", async () => {
    routes.push(["GET /api/beryva/naira", { summary: summary() }]);
    withClient(<NairaHome />);
    expect(await screen.findByText("₦12,500")).toBeInTheDocument();
    expect(screen.getByText("Bank: Simulated")).toBeInTheDocument();
    expect(screen.getByText("ID checks: Simulated")).toBeInTheDocument();
    expect(screen.getByText("Buy and sell: Simulated")).toBeInTheDocument();
    expect(screen.getByText("No real money")).toBeInTheDocument();
    expect(screen.getByText("9912345678")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy account number" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Share/ })).toBeInTheDocument();
    expect(screen.getByText(/₦40,000 left today/)).toBeInTheDocument();
    expect(screen.getByText(/Buying and selling crypto needs Tier 2/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Download PDF/ }).getAttribute("href")).toMatch(/^\/api\/beryva\/naira\/statement\?from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}&format=pdf$/);
  });

  it("names the Monnify sandbox, and offers the simulator's deposit only with the simulator", async () => {
    const monnify = { name: "monnify", label: "Monnify", mode: "sandbox" as const };
    routes.push(["GET /api/beryva/naira", { summary: summary({ modes: { accounts: monnify, kyc: sim, desk: sim }, canSimulateDeposit: false }) }]);
    withClient(<NairaHome />);
    expect(await screen.findByText("Bank: Monnify sandbox")).toBeInTheDocument();
    expect(screen.queryByText("Simulate a deposit")).not.toBeInTheDocument();
    expect(screen.getByText(/Monnify's bank simulator/)).toBeInTheDocument();
  });

  it("simulates a deposit through the webhook path", async () => {
    routes.push(["GET /api/beryva/naira", { summary: summary() }], ["POST /api/beryva/naira/simulate/deposit", { result: "credited" }]);
    withClient(<NairaHome />);
    await userEvent.type(await screen.findByLabelText("Amount (₦)"), "5000");
    await userEvent.click(screen.getByRole("button", { name: "Simulate deposit" }));
    await waitFor(() => expect(calls.find((c) => c.key === "POST /api/beryva/naira/simulate/deposit")?.body).toEqual({ amount: "5000", senderName: "Ada Obi" }));
  });

  it("without an account number, offers one at Tier 1 and asks for the phone at Tier 0", async () => {
    routes.push(["GET /api/beryva/naira", { summary: summary({ account: null }, 0) }]);
    withClient(<NairaHome />);
    expect(await screen.findByText(/Verify your phone number first \(Tier 1\)/)).toBeInTheDocument();
    cleanup();
    routes = [["GET /api/beryva/keys/status", { status: keyStatus() }], ["GET /api/beryva/naira", { summary: summary({ account: null }) }], ["POST /api/beryva/naira/account", { account: null }]];
    withClient(<NairaHome />);
    await userEvent.click(await screen.findByRole("button", { name: "Get my account number" }));
    await waitFor(() => expect(calls.some((c) => c.key === "POST /api/beryva/naira/account")).toBe(true));
  });
});

describe("sending naira", () => {
  it("to a BitKorra user: finds them, reviews, then opens the naira key page", async () => {
    routes.push(
      ["GET /api/beryva/naira/recipient", { recipient: { userId: "c".repeat(24), name: "Bola Ade", username: "bola", avatarUrl: null } }],
      ["POST /api/beryva/naira/transfers", { op: op() }],
      ["GET /api/beryva/naira", { summary: summary() }]
    );
    withClient(<SendNairaScreen initialMode="user" />);
    await userEvent.type(await screen.findByLabelText("BitKorra username"), "@bola");
    expect(await screen.findByText("Bola Ade")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Amount (₦)"), "5000");
    await userEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(await screen.findByRole("heading", { name: "Review your transfer" })).toBeInTheDocument();
    expect(screen.getByText("Free")).toBeInTheDocument();
    const sent = calls.find((c) => c.key === "POST /api/beryva/naira/transfers")!.body as Record<string, unknown>;
    expect(sent).toMatchObject({ username: "bola", amount: "5000" });
    expect(String(sent.idempotencyKey)).toMatch(/^[0-9a-f]{32}$/);
    await userEvent.click(screen.getByRole("button", { name: "Confirm with BitKorra lock" }));
    expect(assign).toHaveBeenCalledWith(`/wallet/keys/naira/${OP}`);
  });

  it("to a bank: looks up the account name first and says when it isn't yours", async () => {
    routes.push(
      ["GET /api/beryva/naira/banks/resolve", { account: { bankCode: "058", bankName: "Guaranty Trust Bank", accountNumber: "0123456782", accountName: "TUNDE BAKARE", ownName: false } }],
      ["GET /api/beryva/naira/banks", { banks: [{ code: "058", name: "Guaranty Trust Bank" }, { code: "044", name: "Access Bank" }] }],
      ["GET /api/beryva/naira", { summary: summary() }]
    );
    withClient(<SendNairaScreen initialMode="bank" />);
    const bank = await screen.findByLabelText("Bank");
    await waitFor(() => expect(screen.getByRole("option", { name: "Access Bank" })).toBeInTheDocument());
    await userEvent.selectOptions(bank, "058");
    await userEvent.type(screen.getByLabelText("Account number"), "0123456782");
    expect(await screen.findByText("TUNDE BAKARE")).toBeInTheDocument();
    expect(screen.getByText(/At Tier 1 you can only send to accounts in your own name/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Amount (₦)"), "6000");
    expect(screen.getByText("Fee ₦25, ₦6,025 in total.")).toBeInTheDocument();
  });
});

describe("buying and selling", () => {
  const quote = (over: Partial<TradeQuoteView> = {}): TradeQuoteView => ({
    side: "buy",
    asset: "USDC",
    rate: 150_750,
    rateFormatted: "₦1,507.50 per USDC",
    naira: 1_522_575,
    nairaFormatted: "₦15,225.75",
    fee: 15_075,
    feeFormatted: "₦150.75",
    crypto: "10000000",
    cryptoFormatted: "10",
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    provider: "BitKorra simulator",
    ...over,
  });

  it("asks for Tier 2 first, and shows USDT as coming later", async () => {
    routes.push(["GET /api/beryva/naira", { summary: summary() }]);
    withClient(<TradeScreen initialSide="buy" initialAsset="USDC" />);
    expect(await screen.findByText(/Buying and selling crypto needs Tier 2/)).toBeInTheDocument();
    cleanup();
    routes = [["GET /api/beryva/keys/status", { status: keyStatus() }], ["GET /api/beryva/naira", { summary: summary({}, 2) }]];
    withClient(<TradeScreen initialSide="buy" initialAsset="USDC" />);
    expect(await screen.findByText("USDT: coming later.")).toBeInTheDocument();
  });

  it("shows the live quote, then a firm one with its timer, and a new quote once it runs out", async () => {
    routes.push(
      ["GET /api/beryva/naira/quote", { quote: quote() }],
      ["POST /api/beryva/naira/trades", { op: op({ kind: "buy", trade: { side: "buy", asset: "USDC", cryptoAmount: "10000000", cryptoFormatted: "10", rateFormatted: "₦1,507.50 per USDC", quoteExpiresAt: new Date(Date.now() + 2_000).toISOString(), toAddress: "0x9858EfFD232B4033E47d90003D41EC34EcaEda94", sendId: null, transferId: null, hash: null, explorerUrl: null, network: "Ethereum Sepolia" } }), quote: quote({ expiresAt: new Date(Date.now() + 2_000).toISOString() }), sendId: null }],
      ["GET /api/beryva/naira", { summary: summary({}, 2) }]
    );
    withClient(<TradeScreen initialSide="buy" initialAsset="USDC" />);
    await userEvent.type(await screen.findByLabelText("You spend (₦)"), "15075");
    expect(await screen.findByText("₦1,507.50 per USDC")).toBeInTheDocument();
    expect(screen.getByText("₦15,225.75")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(await screen.findByText(/This rate holds for \d seconds?\./)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm with BitKorra lock" })).toBeInTheDocument();
    expect(await screen.findByText("This quote expired. Get a new one to continue.", undefined, { timeout: 4_000 })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Get a new quote" })).toBeInTheDocument();
  });

  it("a sell continues on the send key page", async () => {
    routes.push(
      ["GET /api/beryva/naira/quote", { quote: quote({ side: "sell" }) }],
      ["POST /api/beryva/naira/trades", { op: op({ kind: "sell", direction: "in" }), quote: quote({ side: "sell" }), sendId: "d".repeat(24) }],
      ["GET /api/beryva/naira", { summary: summary({}, 2) }]
    );
    withClient(<TradeScreen initialSide="sell" initialAsset="USDC" />);
    await userEvent.type(await screen.findByLabelText("You sell (USDC)"), "10");
    await userEvent.click(screen.getByRole("button", { name: "Review" }));
    await userEvent.click(await screen.findByRole("button", { name: "Continue to send" }));
    expect(assign).toHaveBeenCalledWith(`/wallet/keys/send/${"d".repeat(24)}`);
  });
});

describe("the naira key page", () => {
  it("the PIN covers this operation's intent, then it's confirmed and the wallet is forgotten", async () => {
    sendFlowsMock.confirmSendWithPin.mockResolvedValue({ ok: true });
    routes.push([`GET /api/beryva/naira/ops/${OP}`, { op: op() }], [`POST /api/beryva/naira/ops/${OP}/confirm`, { op: op({ status: "completed" }) }]);
    withClient(<NairaConfirm userId={USER} opId={OP} />);
    expect(await screen.findByText("Bola Ade (@bola)")).toBeInTheDocument();
    expect(screen.getByText("Simulated: no real money")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("BitKorra PIN"), "482913");
    await userEvent.click(screen.getByRole("button", { name: "Confirm and send" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(`/wallet/naira/op/${OP}?done=1`));
    expect(sendFlowsMock.confirmSendWithPin).toHaveBeenCalledWith({ userId: USER, deviceId: DEVICE, pin: "482913", sendId: OP, intentHash: `0x${"1".repeat(64)}` });
    expect(keysMock.wipe).toHaveBeenCalled();
    expect(calls.some((c) => c.key === `POST /api/beryva/naira/ops/${OP}/confirm`)).toBe(true);
  });

  it("a wrong PIN moves nothing and says how many tries are left", async () => {
    sendFlowsMock.confirmSendWithPin.mockResolvedValue({ ok: false, wrongPin: true, device: { ...keyStatus().device!, attemptsLeft: 4 } });
    routes.push([`GET /api/beryva/naira/ops/${OP}`, { op: op() }]);
    withClient(<NairaConfirm userId={USER} opId={OP} />);
    await userEvent.type(await screen.findByLabelText("BitKorra PIN"), "111111");
    await userEvent.click(screen.getByRole("button", { name: "Confirm and send" }));
    expect(await screen.findByText(/That PIN isn't right. Nothing moved. 4 tries left/)).toBeInTheDocument();
    expect(calls.some((c) => c.key.includes("/confirm"))).toBe(false);
  });

  it("an expired buy quote can't be confirmed", async () => {
    routes.push([`GET /api/beryva/naira/ops/${OP}`, { op: op({ kind: "buy", expiresAt: new Date(Date.now() - 1_000).toISOString() }) }]);
    withClient(<NairaConfirm userId={USER} opId={OP} />);
    expect(await screen.findByText("This quote expired. Get a new one.")).toBeInTheDocument();
    expect(screen.queryByLabelText("BitKorra PIN")).not.toBeInTheDocument();
  });
});

describe("history and notifications", () => {
  it("a naira row opens its naira receipt", () => {
    withClient(<TransferRow transfer={{ kind: "naira", transferId: OP, asset: "NGN", symbol: "NGN", opKind: "deposit", direction: "in", title: "From Ada Obi", amountFormatted: "₦2,000", status: "confirmed", at: new Date().toISOString() }} />);
    const link = screen.getByRole("link", { name: /From Ada Obi: plus ₦2,000, done/ });
    expect(link.getAttribute("href")).toBe(`/wallet/naira/op/${OP}`);
  });

  it("describes naira notifications", () => {
    const n = (detail: string) => describeNotification({ type: "beryva_payment", detail, actor: { userId: "x", name: "Ada", username: "ada", avatarUrl: null } } as never);
    expect(n("naira_deposit|₦2,000|").action).toBe("₦2,000 arrived in your naira account.");
    expect(n("naira_received_from|₦500|").action).toBe("sent you ₦500. It's in your naira balance.");
    expect(n("naira_payout_failed|₦500|").action).toContain("back in your naira balance");
    expect(n("naira_buy_done|₦15,075|10 USDC").action).toBe("You bought 10 USDC for ₦15,075. It's in your BitKorra wallet.");
  });
});

describe("copy rules", () => {
  it("naira screens and messages use no em dashes and none of the banned words", () => {
    const banned = /\b(elevate|unleash|seamless|revolutionize|supercharge|empower|game-changer|cutting-edge)\b/i;
    const dirs = ["components/beryva/naira", "server/beryva/naira", "lib/beryva/naira"];
    const files = dirs.flatMap((d) => readdirSync(join(process.cwd(), d), { recursive: true }).map((f) => join(process.cwd(), d, String(f)))).filter((f) => /\.(ts|tsx)$/.test(f));
    files.push(join(process.cwd(), "components/beryva/keys/naira-confirm.tsx"));
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      expect(text, f).not.toContain("—");
      expect(text, f).not.toMatch(banned);
    }
  });
});

