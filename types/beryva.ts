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
  unlock: { expiresAt: string; idleExpiresAt: string } | null;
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

export interface SendView {
  sendId: string;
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
}

export interface HistoryPageView {
  items: TransferView[];
  nextCursor: string | null;
  unavailable: ("solana" | "bitcoin" | "sepolia")[];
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
