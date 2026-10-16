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
