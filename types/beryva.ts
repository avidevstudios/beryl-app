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
