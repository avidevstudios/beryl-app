import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { MarketScreen } from "@/components/beryva/p2p/market-screen";
import { OrderScreen } from "@/components/beryva/p2p/order-screen";
import { ToastProvider } from "@/components/ui/toast";
import type { AdView, OrderView } from "@/hooks/beryva/use-p2p";

// Phase I-8: the main P2P screens.

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/wallet/p2p" }));

const SOL = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";

const ad = (over: Partial<AdView> = {}): AdView => ({
  adId: "a".repeat(24),
  side: "sell",
  chain: "solana",
  asset: "USDC",
  priceType: "fixed",
  price: 160_000,
  marginPercent: null,
  minNgn: 500_000,
  maxNgn: 5_000_000,
  methods: ["bank", "naira_balance"],
  bankName: "Test Bank",
  windowMinutes: 15,
  terms: "Pay from your own account.",
  status: "active",
  pausedReason: null,
  mine: false,
  merchant: { userId: "b".repeat(24), name: "Ada Seller", username: "ada", avatarUrl: null, stats: { orders: 12, completed: 11, completionPercent: 92, avgReleaseSeconds: 240 } },
  ...over,
});

const order = (over: Partial<OrderView> = {}): OrderView => ({
  orderId: "c".repeat(24),
  ref: "P-ABC123",
  role: "seller",
  status: "paid",
  chain: "solana",
  asset: "USDC",
  amount: "10000000",
  amountText: "10 USDC",
  naira: 1_600_000,
  nairaText: "₦16,000",
  price: 160_000,
  method: "bank",
  bank: { bankName: "Test Bank", accountNumber: "0123456789", accountName: "ADA SELLER" },
  windowMinutes: 15,
  terms: "",
  counterparty: { userId: "d".repeat(24), name: "Bayo Buyer", username: "bayo", stats: { orders: 3, completionPercent: 100 } },
  myAddress: SOL,
  mySource: "beryva",
  fundBy: new Date(Date.now() + 600_000).toISOString(),
  deadline: new Date(Date.now() + 600_000).toISOString(),
  actions: ["release", "dispute"],
  nairaOpId: null,
  nairaPaid: false,
  disputeRef: null,
  txs: [{ step: "fund", hash: "5sig", url: "https://explorer.solana.com/tx/5sig?cluster=devnet", at: new Date().toISOString() }],
  steps: [],
  rated: false,
  createdAt: new Date().toISOString(),
  ...over,
});

let fetchMock: ReturnType<typeof vi.fn>;
function stubFetch(routes: Record<string, unknown | ((body: unknown) => { status?: number; body: unknown })>) {
  fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${url}`;
    const route = routes[key] ?? routes[`${init?.method ?? "GET"} ${url.split("?")[0]}`];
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

const withClient = (node: ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider>{node}</ToastProvider>
    </QueryClientProvider>
  );

const assign = vi.fn();
beforeEach(() => {
  assign.mockReset();
  vi.stubGlobal("location", { ...window.location, assign });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("P2P market", () => {
  it("shows each ad with the merchant's record, price, range and methods, and the escrow promise", async () => {
    stubFetch({
      "GET /api/beryva/p2p/market": { ads: [ad()] },
      "GET /api/beryva/p2p/orders": { orders: [] },
    });
    withClient(<MarketScreen />);
    const list = await screen.findByRole("list", { name: "Ads" });
    const card = within(list).getByRole("listitem");
    expect(within(card).getByText(/Ada Seller/)).toBeInTheDocument();
    expect(within(card).getByText(/12 orders, 92% completed, releases in about 4 min/)).toBeInTheDocument();
    expect(within(card).getByText("₦1,600 per USDC")).toBeInTheDocument();
    expect(within(card).getByText(/₦5,000 to ₦50,000 · Solana devnet · Bank transfer, BitKorra naira balance · pay within 15 min/)).toBeInTheDocument();
    expect(screen.getByText(/locked in escrow on chain before you pay/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/—/);
  });

  it("filters go to the server, and an empty result says so", async () => {
    stubFetch({ "GET /api/beryva/p2p/market": { ads: [] }, "GET /api/beryva/p2p/orders": { orders: [] } });
    withClient(<MarketScreen />);
    expect(await screen.findByText("No ads match")).toBeInTheDocument();
    await userEvent.click(within(screen.getByRole("radiogroup", { name: "Network" })).getByRole("radio", { name: "Sepolia" }));
    await userEvent.click(within(screen.getByRole("radiogroup", { name: "Pay with" })).getByRole("radio", { name: "Naira balance" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u) === "/api/beryva/p2p/market?want=buy&chain=sepolia&method=naira_balance")).toBe(true));
  });

  it("taking an ad opens an order with the amount, method and wallet, then goes to the order", async () => {
    stubFetch({
      "GET /api/beryva/p2p/market": { ads: [ad()] },
      "GET /api/beryva/p2p/orders": { orders: [] },
      "GET /api/beryva/p2p/wallets": { beryva: true, wallets: [{ chain: "solana", address: SOL, source: "linked" }] },
      "POST /api/beryva/p2p/orders": { order: { orderId: "e".repeat(24) } },
    });
    withClient(<MarketScreen />);
    await userEvent.click(await screen.findByRole("button", { name: "Buy USDC" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText(/Amount in naira/), "16000");
    expect(within(dialog).getByText("About 10 USDC")).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByRole("radio", { name: "Your BitKorra wallet" })).toBeInTheDocument());
    await userEvent.click(within(dialog).getByRole("button", { name: "Open the order" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(`/wallet/p2p/order/${"e".repeat(24)}`));
    expect(bodyOf("POST", "/api/beryva/p2p/orders")).toMatchObject({ adId: "a".repeat(24), naira: 1_600_000, method: "bank", wallet: { source: "beryva" }, idempotencyKey: expect.any(String) });
  });

  it("My orders lists the person's orders with their status", async () => {
    stubFetch({
      "GET /api/beryva/p2p/market": { ads: [] },
      "GET /api/beryva/p2p/orders": { orders: [order({ role: "buyer", status: "escrowed" })] },
    });
    withClient(<MarketScreen />);
    await userEvent.click(screen.getByRole("button", { name: "My orders" }));
    const list = await screen.findByRole("list", { name: "Your orders" });
    expect(within(list).getByText("Buy 10 USDC for ₦16,000")).toBeInTheDocument();
    expect(within(list).getByText(/P-ABC123 · Crypto locked. Waiting for the buyer to pay/)).toBeInTheDocument();
  });
});

describe("P2P order", () => {
  const base = `/api/beryva/p2p/orders/${"c".repeat(24)}`;

  it("seller, buyer says paid: the warning, the timer, the bank details, the transaction link, chat and proof", async () => {
    stubFetch({
      [`GET ${base}`]: { order: order() },
      [`GET ${base}/chat`]: { chat: { messages: [{ id: "1", mine: false, system: true, text: "The buyer marked the order paid.", at: new Date().toISOString() }] } },
      [`GET ${base}/proof`]: { items: [{ proofId: "p1", fileName: "receipt.png", size: 2048, mine: false, at: new Date().toISOString() }] },
    });
    withClient(<OrderScreen orderId={"c".repeat(24)} />);
    expect(await screen.findByRole("heading", { name: "Sell 10 USDC" })).toBeInTheDocument();
    expect(screen.getByText("Buyer says paid. Waiting for the seller to release")).toBeInTheDocument();
    expect(screen.getByText(/Never release before the money is in your account/)).toBeInTheDocument();
    expect(screen.getByText(/Payment window:/)).toBeInTheDocument();
    expect(screen.getByText("0123456789")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /fund: view on Solana Explorer/ })).toHaveAttribute("href", "https://explorer.solana.com/tx/5sig?cluster=devnet");
    expect(await screen.findByText("The buyer marked the order paid.")).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: /receipt.png/ })).toHaveAttribute("href", `${base}/proof/p1`);
  });

  it("release asks first, then hands the BitKorra step to the lock screen", async () => {
    stubFetch({
      [`GET ${base}`]: { order: order() },
      [`GET ${base}/chat`]: { chat: { messages: [] } },
      [`GET ${base}/proof`]: { items: [] },
      [`POST ${base}/step`]: { step: { sendIds: ["s".repeat(24)], external: null } },
    });
    withClient(<OrderScreen orderId={"c".repeat(24)} />);
    await userEvent.click(await screen.findByRole("button", { name: "Release the crypto" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/Releasing can't be undone/)).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u]) => u === `${base}/step`)).toBe(false);
    await userEvent.click(within(dialog).getByRole("button", { name: "Release the crypto" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(`/wallet/keys/send/${"s".repeat(24)}`));
    expect(bodyOf("POST", `${base}/step`)).toMatchObject({ action: "release", idempotencyKey: expect.any(String) });
  });

  it("buyer in dispute sees the case, and only the actions the server allows", async () => {
    stubFetch({
      [`GET ${base}`]: { order: order({ role: "buyer", status: "disputed", actions: [], disputeRef: "D-42", bank: null }) },
      [`GET ${base}/chat`]: { chat: { messages: [] } },
      [`GET ${base}/proof`]: { items: [] },
    });
    withClient(<OrderScreen orderId={"c".repeat(24)} />);
    expect(await screen.findByText("Case D-42. BitKorra will message you here.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Release the crypto" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open a dispute" })).not.toBeInTheDocument();
  });

  it("a finished order asks for a rating once", async () => {
    stubFetch({
      [`GET ${base}`]: { order: order({ role: "buyer", status: "released", actions: ["rate"] }) },
      [`GET ${base}/chat`]: { chat: { messages: [] } },
      [`GET ${base}/proof`]: { items: [] },
      [`POST ${base}/rate`]: { ok: true },
    });
    withClient(<OrderScreen orderId={"c".repeat(24)} />);
    await userEvent.click(await screen.findByRole("button", { name: "Good" }));
    await waitFor(() => expect(bodyOf("POST", `${base}/rate`)).toEqual({ good: true }));
    expect(screen.queryByRole("textbox", { name: "Message" })).not.toBeInTheDocument();
  });
});
