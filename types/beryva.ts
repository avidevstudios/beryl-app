import type { NairaActivityView } from "@/types/beryva-naira";

// Phase I-3: Beryva API shapes for the client (mirrors server/beryva/*).

export interface BeryvaAccountView {
  opened: boolean;
  openedAt: string | null;
  noticeOutdated: boolean;
  walletCount: number;
}

export interface LinkedWalletView {
  walletId: string;
  /** Checksummed. */
  address: string;
  shortAddress: string;
  nickname: string | null;
  isMain: boolean;
  signatureType: "eoa" | "contract";
  linkedAt: string;
  explorerUrl: string;
}

export interface WalletBalance {
  key: "ETH" | "USDC";
  symbol: string;
  name: string;
  /** Base units, as a decimal string. */
  amount: string;
  formatted: string;
}

export interface WalletBalancesView {
  walletId: string;
  ok: boolean;
  balances: WalletBalance[];
  error: string | null;
}

// Phase I-4: the in-app wallet and the Beryva lock (mirrors server/beryva/lock/*).

export interface WalletAddressesView {
  evm: string;
  sol: string;
  btc: string;
}

export interface DeviceStatusView {
  deviceId: string;
  label: string;
  status: "pending" | "active" | "revoked";
  pinSet: boolean;
  pinDisabled: boolean;
  lockedUntil: string | null;
  attemptsLeft: number;
  current: boolean;
  /** Phase I-5 (absent in older responses). */
  gateSet?: boolean;
}

export interface KeyStatusView {
  opened: boolean;
  hasWallet: boolean;
  unlocked: boolean;
  /** Phase DEMO: `demo` on a demo account (no lock, so nothing locks it on the client either). */
  unlock: { expiresAt: string; idleExpiresAt: string; demo?: boolean } | null;
  /** Phase DEMO: a "Try the demo" account. */
  demo?: boolean;
  addresses: WalletAddressesView | null;
  createdAt: string | null;
  passkeyCount: number;
  device: DeviceStatusView | null;
  /** Phase I-5 (absent in older responses). */
  btcChangeRegistered?: boolean;
  startOver: { requestedAt: string; readyAt: string; ready: boolean } | null;
}

export interface WalletAssetView {
  key: "ETH" | "USDC" | "SOL" | "BTC";
  symbol: string;
  name: string;
  network: string;
  address: string;
  explorerUrl: string;
  explorerName: string;
  faucets: { name: string; url: string }[];
  ok: boolean;
  amount: string | null;
  formatted: string | null;
  error: string | null;
}

export interface BeryvaDeviceItem {
  deviceId: string;
  label: string;
  addedAt: string;
  lastUsedAt: string | null;
  pinDisabled: boolean;
}

export interface BeryvaPasskeyItem {
  passkeyId: string;
  label: string;
  canOpenWallet: boolean;
  addedAt: string;
  lastUsedAt: string | null;
}

// Phase I-5: sends, history, receipts, chat payments (mirrors server/beryva/send/*).

export type WalletAssetKeyView = "ETH" | "USDC" | "SOL" | "BTC";

export interface PersonView {
  userId: string;
  name: string;
  username: string;
  avatarUrl: string | null;
}

/** Phase I-6: a swap's reviewed quote, and its real payout once confirmed. */
export interface SwapDetailsView {
  from: "ETH" | "USDC";
  to: "ETH" | "USDC";
  amountIn: string;
  amountInFormatted: string;
  quotedOut: string;
  quotedOutFormatted: string;
  minOut: string;
  minOutFormatted: string;
  actualOutFormatted: string | null;
  slippageBps: number;
  priceImpactBps: number;
}

export interface SendView {
  sendId: string;
  /** Phase I-6: "transfer", or a Beryva Swap step. Phase W-1: or a Beryl Names action ("name"). */
  kind: "transfer" | "swap" | "approve" | "name" | "creator" | "p2p";
  /** Phase I-8: a P2P escrow step. */
  p2p?: { chain: "solana" | "sepolia"; action: string; intent: Record<string, unknown>; orderId: string } | null;
  /** Phase W-2: a tip, purchase or paid-post step, with its exact reviewed intent. */
  creator?: { chain: "solana" | "sepolia"; action: string; intent: Record<string, unknown>; paymentId: string | null; paidPostId: string | null } | null;
  swap: SwapDetailsView | null;
  /** Phase W-1: the Beryl Names action of a "name" step. */
  names?: NameStepView | null;
  /** Phase I-6: the exact call a linked wallet sends for a swap step. */
  call: { to: string; data: string; value: string } | null;
  status: "draft" | "broadcasting" | "pending" | "confirmed" | "failed" | "cancelled";
  source: "beryva" | "linked";
  linkedWalletId: string | null;
  asset: WalletAssetKeyView;
  symbol: string;
  assetName: string;
  network: string;
  networkKey: "sepolia" | "solana-devnet" | "bitcoin-signet";
  from: string;
  to: string;
  recipient: PersonView | null;
  /** Phase W-1: the name.beryl it was sent to, with ".beryl". */
  recipientName?: string | null;
  amount: string;
  amountFormatted: string;
  fee: { estimated: string; max: string; estimatedFormatted: string; maxFormatted: string; symbol: string; speed: "slow" | "normal" | "fast" | null; rate: number | null };
  totalFormatted: string | null;
  estimatedTime: string;
  firstToAddress: boolean;
  hash: string | null;
  explorerUrl: string | null;
  explorerName: string;
  confirmations: number;
  failure: string | null;
  chat: { chatId: string | null; groupId: string | null } | null;
  transferId: string | null;
  /** Phase I-7: the naira trade this send is part of (a sell sends crypto to Beryva's test treasury). Absent in older responses. */
  naira?: { opId: string; role: "buy" | "sell" } | null;
  expiresAt: string;
  createdAt: string;
  broadcastAt: string | null;
}

export interface PreparedSendView {
  send: SendView;
  unsigned: { payload: string; intentHash: string };
  ownBtc: string[] | null;
}

export interface RecipientLookupView extends PersonView {
  address: string | null;
}

export interface SendLimitView {
  asset: WalletAssetKeyView;
  perSend: string;
  daily: string;
  usedToday: string;
  leftToday: string;
}

export interface TransferView {
  transferId: string;
  asset: WalletAssetKeyView;
  symbol: string;
  assetName: string;
  network: string;
  direction: "in" | "out";
  amount: string;
  amountFormatted: string;
  fee: string | null;
  feeFormatted: string | null;
  feeSymbol: string;
  from: string;
  to: string;
  counterparty: PersonView | null;
  status: "pending" | "confirmed" | "failed";
  confirmations: number;
  failure: string | null;
  hash: string;
  explorerUrl: string;
  explorerName: string;
  at: string;
  sendId: string | null;
  source: "beryva" | "linked" | "chain";
  /** Phase I-6. */
  kind: "transfer" | "swap" | "approve" | "tip" | "purchase" | "p2p";
  /** Phase I-8: the P2P order. */
  p2p?: { orderId: string; ref: string; label: string } | null;
  swap: { from: string; to: string; amountInFormatted: string; amountOutFormatted: string; final: boolean } | null;
  /** Phase W-2: a tip or paid-post purchase ("Tip", "Paid post"), and its payment. */
  creator?: { paymentId: string; label: string } | null;
}

export interface HistoryPageView {
  /** Phase I-7: naira operations too, unless an asset filter leaves them out. */
  items: (TransferView | NairaActivityView)[];
  nextCursor: string | null;
  unavailable: ("solana" | "bitcoin" | "sepolia")[];
  /** Phase I-6: ETH from outside Beryl is listed (the indexer is on). Absent in older responses. */
  indexed?: boolean;
}

export interface PaymentStatusView {
  paymentId: string;
  status: SendView["status"];
  confirmations: number;
  isSender: boolean;
  isRecipient: boolean;
  transferId: string | null;
}

export interface ChatPaymentMember extends PersonView {
  hasWallet: boolean;
}

// Phase I-6: prices, the portfolio and Beryva Swap (mirrors server/beryva/prices/* and server/beryva/swap/*).

export interface AssetPriceView {
  asset: WalletAssetKeyView;
  usd: number;
  ngn: number;
  change24h: { usd: number | null; ngn: number | null };
}

export interface PricesView {
  prices: AssetPriceView[];
  usdToNgn: number;
  source: string;
  updatedAt: string;
  stale: boolean;
}

export interface ChartView {
  asset: WalletAssetKeyView;
  range: "24h" | "7d" | "1m" | "1y";
  points: [number, number][];
  updatedAt: string;
  stale: boolean;
}

export interface SwapQuoteView {
  from: "ETH" | "USDC";
  to: "ETH" | "USDC";
  amountIn: string;
  amountInFormatted: string;
  quotedOut: string;
  quotedOutFormatted: string;
  minOut: string;
  minOutFormatted: string;
  slippageBps: number;
  priceImpactBps: number;
  impact: "low" | "warn" | "high" | "blocked";
  rate: string;
  poolFeeFormatted: string;
  networkFee: { estimatedFormatted: string; maxFormatted: string; symbol: "ETH" };
  needsApproval: boolean;
  balances: { fromFormatted: string; ethFormatted: string };
  problem: string | null;
  limits: { perSwap: string; daily: string; leftToday: string };
  pool: { reserveInFormatted: string; reserveOutFormatted: string };
  quotedAt: string;
}

/** Phase W-1: a Beryl Names action on the key page and in its result. */
export interface NameStepView {
  action: "register" | "transfer_name" | "update_records" | "set_primary" | "clear_primary" | "release";
  name: string;
  owner: string;
  newOwner?: string | null;
  records?: { evm: string | null; sol: string | null; btc: string | null; avatar: string | null } | null;
  withPrimary?: boolean;
}
