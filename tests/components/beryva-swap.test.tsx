import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { parseEther, type Hex } from "viem";
import { ToastProvider } from "@/components/ui/toast";
import type { KeyStatusView, PricesView, SendView, SwapQuoteView, TransferView, WalletAssetView } from "@/types/beryva";

// Phase I-6: the portfolio, the price chart, the asset page, the swap screen
// and swap steps on the confirm key page. The key worker and lock flows are
// mocked (their cryptography and the server are tested in tests/beryva/*).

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

import { PortfolioCard } from "@/components/beryva/prices/portfolio";
import { PriceChart } from "@/components/beryva/prices/price-chart";
import { AssetScreen } from "@/components/beryva/prices/asset-screen";
import { SwapScreen } from "@/components/beryva/swap/swap-screen";
import { SendConfirm } from "@/components/beryva/keys/send-confirm";
import { TransferRow } from "@/components/beryva/send/history-screen";
import { describeNotification } from "@/lib/notifications";
import { buildEvmCall, evmIntentHash, serializeUnsignedEvm } from "@/lib/beryva/tx/evm";
import { buildApproveCall, buildSwapCall } from "@/lib/beryva/tx/swap";
import { setSwapContractsForTests, type SwapContracts } from "@/lib/beryva/swap-config";

const DEVICE = "11111111-1111-4111-8111-111111111111";
const A = { evm: "0x9858EfFD232B4033E47d90003D41EC34EcaEda94", sol: "HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk", btc: "tb1q6rz28mcfaxtmd6v789l9rrlrusdprr9pqcpvkl" };
const CONTRACTS: SwapContracts = {
  chainId: 11155111,
  factory: "0x1111111111111111111111111111111111111111",
  router: "0x2222222222222222222222222222222222222222",
  pair: "0x3333333333333333333333333333333333333333",
  weth: "0x7b79995e5f793A07Bc00c21412e50Ecae098E7f9",
  deployBlock: 1,
};

function keyStatus(over: Partial<KeyStatusView> = {}): KeyStatusView {
  return {
    opened: true,
    hasWallet: true,
    unlocked: true,
    unlock: { expiresAt: new Date(Date.now() + 600_000).toISOString(), idleExpiresAt: new Date(Date.now() + 300_000).toISOString() },
    addresses: A,
    createdAt: new Date().toISOString(),
    passkeyCount: 0,
    device: { deviceId: DEVICE, label: "Chrome on Windows", status: "active", pinSet: true, pinDisabled: false, lockedUntil: null, attemptsLeft: 10, current: true, gateSet: false },
    btcChangeRegistered: true,
    startOver: null,
    ...over,
  };
}

const asset = (key: WalletAssetView["key"], amount: string, formatted: string): WalletAssetView => ({
  key,
  symbol: key,
  name: { ETH: "Sepolia ETH", USDC: "Test USDC", SOL: "Devnet SOL", BTC: "Signet BTC" }[key],
  network: "net",
  address: A.evm,
  explorerUrl: "https://example.test",
  explorerName: "Explorer",
  faucets: [],
  ok: true,
  amount,
  formatted,
  error: null,
});

const PRICES: PricesView = {
  prices: [
    { asset: "ETH", usd: 2500, ngn: 3_875_000, change24h: { usd: 2, ngn: 2.5 } },
    { asset: "USDC", usd: 1, ngn: 1550, change24h: { usd: 0, ngn: 0 } },
    { asset: "SOL", usd: 150, ngn: 232_500, change24h: { usd: -4, ngn: -4 } },
    { asset: "BTC", usd: 60_000, ngn: 93_000_000, change24h: { usd: 1, ngn: 1 } },
  ],
  usdToNgn: 1550,
  source: "CoinGecko",
  updatedAt: new Date().toISOString(),
  stale: false,
};

function sendView(over: Partial<SendView> = {}): SendView {
  return {
    sendId: "a".repeat(24),
    kind: "swap",
    swap: {
      from: "ETH",
      to: "USDC",
      amountIn: parseEther("0.1").toString(),
      amountInFormatted: "0.1",
      quotedOut: "296000000",
      quotedOutFormatted: "296",
      minOut: "294520000",
      minOutFormatted: "294.52",
      actualOutFormatted: null,
      slippageBps: 50,
      priceImpactBps: 99,
    },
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
    to: CONTRACTS.router,
    recipient: null,
    amount: parseEther("0.1").toString(),
    amountFormatted: "0.1",
    fee: { estimated: "1", max: "2", estimatedFormatted: "0.0001", maxFormatted: "0.0002", symbol: "ETH", speed: null, rate: null },
    totalFormatted: null,
    estimatedTime: "about 15 to 30 seconds",
    firstToAddress: false,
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

function quote(over: Partial<SwapQuoteView> = {}): SwapQuoteView {
  return {
    from: "ETH",
    to: "USDC",
    amountIn: parseEther("0.1").toString(),
    amountInFormatted: "0.1",
    quotedOut: "296000000",
    quotedOutFormatted: "296",
    minOut: "294520000",
    minOutFormatted: "294.52",
    slippageBps: 50,
    priceImpactBps: 99,
    impact: "low",
    rate: "1 ETH ≈ 3,000 USDC",
    poolFeeFormatted: "0.0003 ETH",
    networkFee: { estimatedFormatted: "0.0001", maxFormatted: "0.0002", symbol: "ETH" },
    needsApproval: false,
    balances: { fromFormatted: "1", ethFormatted: "1" },
    problem: null,
    limits: { perSwap: "1", daily: "3", leftToday: "3" },
    pool: { reserveInFormatted: "10", reserveOutFormatted: "30,000" },
    quotedAt: new Date().toISOString(),
    ...over,
  };
}

let routes: [string, unknown][];
let calls: { key: string; body: unknown }[];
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
  routes = [];
  calls = [];
  stubFetch();
  for (const m of [...Object.values(keysMock), ...Object.values(sendFlowsMock)]) m.mockReset();
  keysMock.wipe.mockResolvedValue(null);
  keysMock.deviceInfo.mockResolvedValue({ deviceId: DEVICE, signingPublicKey: "x", hasPinSlot: true, hasGateSlot: false, lockProofPublicKey: "02ab" });
  vi.stubGlobal("location", { ...window.location, assign, replace, reload: vi.fn(), pathname: "/wallet/swap", href: "http://localhost/wallet/swap" });
  setSwapContractsForTests(CONTRACTS);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  assign.mockReset();
  replace.mockReset();
  setSwapContractsForTests(undefined);
});

describe("the portfolio", () => {
  const holdings = [asset("ETH", parseEther("1.5").toString(), "1.5"), asset("USDC", "25000000", "25"), { ...asset("BTC", "0", "0"), ok: false, amount: null, formatted: null }];

  it("totals the wallet in naira, with the 24-hour change, the source and the test-coin note", () => {
    const onCurrency = vi.fn();
    withClient(<PortfolioCard assets={holdings} prices={PRICES} pricesError={null} loading={false} currency="ngn" onCurrency={onCurrency} />);
    // 1.5 × ₦3,875,000 + 25 × ₦1,550
    expect(screen.getByText("₦5,851,250.00")).toBeInTheDocument();
    expect(screen.getByText(/\+₦141,768\.29 \(\+2\.48%\)/)).toBeInTheDocument();
    expect(screen.getByText(/Not counted: BTC/)).toBeInTheDocument();
    expect(screen.getByText(/Test coins have no real value/)).toBeInTheDocument();
    expect(screen.getByText(/Indicative rate from CoinGecko: 1 USD ≈ ₦1,550\.00/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "USD" }));
    expect(onCurrency).toHaveBeenCalledWith("usd");
  });

  it("without prices, says so and keeps the balances", () => {
    withClient(<PortfolioCard assets={holdings} prices={undefined} pricesError={null} loading={false} currency="usd" onCurrency={vi.fn()} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Prices aren't available right now. Your balances below are still up to date.");
  });
});

describe("the price chart", () => {
  const points: [number, number][] = [
    [Date.UTC(2026, 9, 20, 10), 2400],
    [Date.UTC(2026, 9, 20, 12), 2550],
    [Date.UTC(2026, 9, 20, 14), 2500],
  ];

  it("sums itself up for screen readers, reads values with the keyboard, and has a table view", async () => {
    const user = userEvent.setup();
    withClient(<PriceChart points={points} currency="usd" range="24h" title="Real ETH price in USD" />);
    const chart = screen.getByRole("img");
    expect(chart).toHaveAccessibleName("Real ETH price in USD, 24H: from $2,400.00 to $2,500.00 (+4.17%). Low $2,400.00, high $2,550.00.");
    chart.focus();
    await user.keyboard("{ArrowLeft}");
    expect(screen.getAllByText("$2,550.00").length).toBeGreaterThan(0);
    await user.keyboard("{Home}");
    expect(screen.getAllByText("$2,400.00").length).toBeGreaterThan(0);
    const table = screen.getByRole("table", { hidden: true });
    expect(within(table).getAllByRole("row", { hidden: true })).toHaveLength(4);
  });

  it("says when there isn't enough data", () => {
    withClient(<PriceChart points={[points[0]!]} currency="usd" range="1y" title="t" />);
    expect(screen.getByText(/isn't enough price data/)).toBeInTheDocument();
  });
});

describe("the asset page", () => {
  const setup = (key: "ETH" | "SOL") => {
    routes = [
      ["GET /api/beryva/keys/status", { status: keyStatus() }],
      ["GET /api/beryva/keys/assets", { assets: [asset("ETH", parseEther("2").toString(), "2"), asset("SOL", "1000000000", "1")], checkedAt: "" }],
      ["GET /api/beryva/prices/", { chart: { asset: key, range: "24h", points: [[1, 2400], [2, 2500]], updatedAt: new Date().toISOString(), stale: false } }],
      ["GET /api/beryva/prices", { prices: PRICES }],
      ["GET /api/beryva/history", { items: [], nextCursor: null, unavailable: [], indexed: true }],
    ];
    withClient(<AssetScreen asset={key} />);
  };

  it("shows the real coin's price, the chart, your balance and its display value, and Send, Receive and Swap", async () => {
    setup("ETH");
    expect(await screen.findByText("₦3,875,000.00", { selector: "p" })).toBeInTheDocument();
    expect(await screen.findByText("₦7,750,000.00 if it were real")).toBeInTheDocument();
    expect(await screen.findByRole("img", { name: /Real ETH price in NGN/ })).toBeInTheDocument();
    expect(screen.getByText(/naira chart uses today's indicative rate/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Swap/ })).toHaveAttribute("href", "/wallet/swap?from=eth");
    expect(screen.getByRole("link", { name: /Receive/ })).toHaveAttribute("href", "/wallet/receive/eth");
    expect(calls.some((c) => c.key === "GET /api/beryva/prices/eth/chart?range=24h")).toBe(true);
    await userEvent.setup().click(screen.getByRole("tab", { name: "1Y" }));
    await waitFor(() => expect(calls.some((c) => c.key === "GET /api/beryva/prices/eth/chart?range=1y")).toBe(true));
  });

  it("SOL swaps are coming later", async () => {
    setup("SOL");
    expect(await screen.findByText(/Swap: coming later/)).toBeInTheDocument();
  });
});

describe("the swap screen", () => {
  const base = (q: SwapQuoteView, extra: [string, unknown][] = []) => {
    routes = [
      ["GET /api/beryva/keys/status", { status: keyStatus() }],
      ["GET /api/beryva/keys/assets", { assets: [asset("ETH", parseEther("1").toString(), "1"), asset("USDC", "500000000", "500")], checkedAt: "" }],
      ["GET /api/beryva/wallets/balances", { items: [], checkedAt: "" }],
      ["GET /api/beryva/wallets", { wallets: [] }],
      ["GET /api/beryva/swap/quote", { quote: q }],
      ...extra,
    ];
  };

  it("before deployment, says Swap isn't set up", () => {
    base(quote());
    withClient(<SwapScreen initialFrom="ETH" approvalId={null} deployed={null} walletConnectProjectId={null} />);
    expect(screen.getByText("BitKorra Swap isn't set up yet")).toBeInTheDocument();
    expect(screen.getByText(/SOL and BTC swaps: coming later/)).toBeInTheDocument();
  });

  it("shows a live quote (at least, price impact, fees), then the review and the confirm key page", async () => {
    const user = userEvent.setup();
    base(quote(), [["POST /api/beryva/swaps", { send: sendView(), reused: false }]]);
    withClient(<SwapScreen initialFrom="ETH" approvalId={null} deployed={{ router: CONTRACTS.router, pair: CONTRACTS.pair }} walletConnectProjectId={null} />);
    await user.type(await screen.findByLabelText("Amount of ETH"), "0.1");
    expect(await screen.findByText("294.52 USDC", { exact: false })).toBeInTheDocument();
    expect(screen.getByText("1 ETH ≈ 3,000 USDC")).toBeInTheDocument();
    expect(screen.getByText(/0\.3%, 0\.0003 ETH, kept by the pool/)).toBeInTheDocument();
    await waitFor(() => expect(calls.some((c) => c.key.startsWith("GET /api/beryva/swap/quote?from=ETH&amount=0.1&slippageBps=50"))).toBe(true));
    await user.click(screen.getByRole("tab", { name: "1%" }));
    await waitFor(() => expect(calls.some((c) => c.key.includes("slippageBps=100"))).toBe(true));
    await user.click(screen.getByRole("button", { name: "Review swap" }));
    expect(await screen.findByRole("heading", { name: "Review your swap" })).toBeInTheDocument();
    expect(calls.find((c) => c.key === "POST /api/beryva/swaps")!.body).toMatchObject({ from: "ETH", amount: "0.1", slippageBps: 100 });
    expect(screen.getByRole("link", { name: "Confirm and swap" })).toHaveAttribute("href", `/wallet/keys/send/${"a".repeat(24)}`);
  });

  it("USDC: the approval is step 1, clearly labelled, and opens the confirm key page", async () => {
    const user = userEvent.setup();
    base(quote({ from: "USDC", to: "ETH", amountInFormatted: "250", needsApproval: true }), [
      ["POST /api/beryva/swap/approvals", { send: sendView({ kind: "approve", swap: null, sendId: "b".repeat(24), asset: "USDC" }), alreadyApproved: false }],
    ]);
    withClient(<SwapScreen initialFrom="USDC" approvalId={null} deployed={{ router: CONTRACTS.router, pair: CONTRACTS.pair }} walletConnectProjectId={null} />);
    await user.type(await screen.findByLabelText("Amount of USDC"), "250");
    expect(await screen.findByText(/Step 1 of 2: allow BitKorra Swap to use exactly 250 USDC/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Allow 250 USDC" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(`/wallet/keys/send/${"b".repeat(24)}`));
    expect(calls.find((c) => c.key === "POST /api/beryva/swap/approvals")!.body).toMatchObject({ amount: "250" });
  });

  it("back from the approval, follows it until it confirms", async () => {
    base(quote({ from: "USDC", to: "ETH", needsApproval: false }), [
      ["GET /api/beryva/sends/", { send: sendView({ kind: "approve", swap: null, asset: "USDC", amountFormatted: "250", status: "pending", hash: "0xab", explorerUrl: "https://sepolia.etherscan.io/tx/0xab" }) }],
    ]);
    withClient(<SwapScreen initialFrom="ETH" approvalId={"b".repeat(24)} deployed={{ router: CONTRACTS.router, pair: CONTRACTS.pair }} walletConnectProjectId={null} />);
    expect(await screen.findByText(/Waiting for the network to confirm the approval/)).toBeInTheDocument();
    expect(screen.getByLabelText("Amount of USDC")).toHaveValue("250");
  });

  it("a quote's problem is shown and blocks the review", async () => {
    const user = userEvent.setup();
    base(quote({ problem: "That's more than you have. You have 0.01 ETH.", impact: "high", priceImpactBps: 800 }));
    withClient(<SwapScreen initialFrom="ETH" approvalId={null} deployed={{ router: CONTRACTS.router, pair: CONTRACTS.pair }} walletConnectProjectId={null} />);
    await user.type(await screen.findByLabelText("Amount of ETH"), "5");
    expect(await screen.findByText("That's more than you have. You have 0.01 ETH.")).toBeInTheDocument();
    expect(screen.getByText("Large price impact")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review swap" })).toBeDisabled();
  });
});

describe("swap steps on the confirm key page", () => {
  const deadline = Math.floor(Date.now() / 1000) + 1200;

  it("a swap shows what goes in, the least that comes out and that it pays this wallet; the worker gets the minimum", async () => {
    const user = userEvent.setup();
    const call = buildSwapCall({ from: "ETH", amountIn: parseEther("0.1"), minOut: 294_520_000n, recipient: A.evm, deadline });
    const unsigned = serializeUnsignedEvm(buildEvmCall({ call, nonce: 0, gas: 150_000n, maxFeePerGas: 2_000_000_000n, maxPriorityFeePerGas: 1n }));
    routes = [
      ["GET /api/beryva/keys/status", { status: keyStatus() }],
      ["POST /api/beryva/sends/", { send: sendView(), unsigned: { payload: unsigned, intentHash: evmIntentHash(unsigned as Hex) }, ownBtc: null }],
    ];
    sendFlowsMock.confirmSendWithPin.mockResolvedValue({ ok: true });
    sendFlowsMock.signAndSubmit.mockResolvedValue({ send: sendView({ status: "pending", transferId: "t".repeat(24) }) });
    withClient(<SendConfirm userId="u1" sendId={"a".repeat(24)} />);
    expect(await screen.findByText("You swap")).toBeInTheDocument();
    expect(screen.getByText(/294\.52 USDC/)).toBeInTheDocument();
    expect(screen.getByText("Paid out to")).toBeInTheDocument();
    expect(screen.getByText(A.evm)).toBeInTheDocument();
    await user.type(screen.getByLabelText("BitKorra PIN"), "482913");
    await user.click(screen.getByRole("button", { name: "Confirm and swap" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(`/wallet/tx/${"t".repeat(24)}?sent=1`));
    expect(sendFlowsMock.signAndSubmit).toHaveBeenCalledWith(
      "a".repeat(24),
      expect.objectContaining({ asset: "ETH", expect: { to: CONTRACTS.router, amount: parseEther("0.1").toString(), kind: "swap", minOut: "294520000" } })
    );
  });

  it("refuses a swap that pays out elsewhere or has another minimum than the review", async () => {
    const call = buildSwapCall({ from: "ETH", amountIn: parseEther("0.1"), minOut: 1n, recipient: A.evm, deadline });
    const unsigned = serializeUnsignedEvm(buildEvmCall({ call, nonce: 0, gas: 150_000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n }));
    routes = [
      ["GET /api/beryva/keys/status", { status: keyStatus() }],
      ["POST /api/beryva/sends/", { send: sendView(), unsigned: { payload: unsigned, intentHash: evmIntentHash(unsigned as Hex) }, ownBtc: null }],
    ];
    withClient(<SendConfirm userId="u1" sendId={"a".repeat(24)} />);
    expect(await screen.findByText(/doesn't match the send you reviewed/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Start a new swap" })).toHaveAttribute("href", "/wallet/swap");
  });

  it("an approval says what it allows, and goes back to the swap afterwards", async () => {
    const user = userEvent.setup();
    const unsigned = serializeUnsignedEvm(buildEvmCall({ call: buildApproveCall(250_000_000n), nonce: 0, gas: 60_000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n }));
    const approve = sendView({ kind: "approve", swap: null, asset: "USDC", amount: "250000000", amountFormatted: "250" });
    routes = [
      ["GET /api/beryva/keys/status", { status: keyStatus() }],
      ["POST /api/beryva/sends/", { send: approve, unsigned: { payload: unsigned, intentHash: evmIntentHash(unsigned as Hex) }, ownBtc: null }],
    ];
    sendFlowsMock.confirmSendWithPin.mockResolvedValue({ ok: true });
    sendFlowsMock.signAndSubmit.mockResolvedValue({ send: { ...approve, status: "pending" } });
    withClient(<SendConfirm userId="u1" sendId={"a".repeat(24)} />);
    expect(await screen.findByText(/Lets BitKorra Swap take exactly this much test USDC/)).toBeInTheDocument();
    await user.type(screen.getByLabelText("BitKorra PIN"), "482913");
    await user.click(screen.getByRole("button", { name: "Confirm approval" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(`/wallet/swap?approval=${"a".repeat(24)}`));
  });
});

describe("swaps in history and notifications", () => {
  const row = (over: Partial<TransferView>): TransferView => ({
    transferId: "c".repeat(24),
    kind: "swap",
    swap: { from: "ETH", to: "USDC", amountInFormatted: "0.1", amountOutFormatted: "296", final: false },
    asset: "ETH",
    symbol: "ETH",
    assetName: "Sepolia ETH",
    network: "Ethereum Sepolia (test network)",
    direction: "out",
    amount: "1",
    amountFormatted: "0.1",
    fee: null,
    feeFormatted: null,
    feeSymbol: "ETH",
    from: A.evm,
    to: CONTRACTS.router,
    counterparty: null,
    status: "pending",
    confirmations: 0,
    failure: null,
    hash: "0xab",
    explorerUrl: "https://sepolia.etherscan.io/tx/0xab",
    explorerName: "Etherscan (Sepolia)",
    at: new Date().toISOString(),
    sendId: "a".repeat(24),
    source: "beryva",
    ...over,
  });

  it("a swap is one line naming both coins; an approval says what it allowed", () => {
    withClient(
      <ul>
        <TransferRow transfer={row({})} />
        <TransferRow transfer={row({ kind: "approve", swap: null, asset: "USDC", amountFormatted: "250", transferId: "d".repeat(24) })} />
      </ul>
    );
    expect(screen.getByRole("link", { name: /Swapped ETH for USDC: 0\.1 ETH for about 296 USDC, pending/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /USDC approval for BitKorra Swap: 250 USDC allowed/ })).toBeInTheDocument();
  });

  it("notification text for swaps", () => {
    const n = (detail: string) => describeNotification({ type: "beryva_payment", detail, actor: null } as never);
    expect(n("swap_sent|0.1|ETH|296|USDC").action).toBe("Your swap of 0.1 ETH for about 296 USDC is on its way.");
    expect(n("swap_confirmed|0.1|ETH|295.8|USDC").action).toBe("Your swap is confirmed: 0.1 ETH for 295.8 USDC.");
    expect(n("swap_failed|0.1|ETH|296|USDC").action).toBe("Your swap of 0.1 ETH didn't go through. Open it to see why.");
  });
});
