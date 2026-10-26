import type { PersonView } from "@/types/beryva";

// Phase I-7: what the naira routes return (mirrors server/beryva/naira/*).

export interface NairaProviderInfo {
  name: string;
  label: string;
  mode: "sandbox" | "simulated";
}

export interface NairaTierLimits {
  maxBalance: number | null;
  perTransfer: number;
  dailyOut: number;
  trade: { perOrder: number; daily: number } | null;
}

export type NairaTier = 0 | 1 | 2 | 3;

export interface NairaKycView {
  tier: NairaTier;
  phoneVerified: boolean;
  tier2: { method: "bvn" | "nin"; last4: string; legalName: string; verifiedAt: string } | null;
  tier3: { city: string; state: string; verifiedAt: string } | null;
  /** Phase A-1: a proof of address waiting for an admin, or the last one turned down. */
  tier3Review: { status: "pending" | "rejected"; submittedAt: string; city: string; state: string; rejectedMessage: string | null } | null;
  limits: Record<NairaTier, NairaTierLimits>;
  provider: NairaProviderInfo;
}

export interface NairaOpView {
  opId: string;
  kind: "deposit" | "transfer" | "payout" | "buy" | "sell";
  direction: "in" | "out";
  status: "draft" | "processing" | "completed" | "failed" | "cancelled";
  title: string;
  amount: number;
  amountFormatted: string;
  fee: number;
  feeFormatted: string;
  total: number;
  totalFormatted: string;
  counterparty: PersonView | null;
  bank: { bankName: string; accountNumber: string; accountName: string; ownName: boolean } | null;
  deposit: { senderName: string | null } | null;
  trade: {
    side: "buy" | "sell";
    asset: "USDC" | "BTC";
    cryptoAmount: string;
    cryptoFormatted: string;
    rateFormatted: string;
    quoteExpiresAt: string;
    toAddress: string;
    sendId: string | null;
    transferId: string | null;
    hash: string | null;
    explorerUrl: string | null;
    network: string;
  } | null;
  note: string | null;
  failure: string | null;
  provider: string;
  reference: string;
  intentHash: string | null;
  createdAt: string;
  completedAt: string | null;
  expiresAt: string | null;
}

export interface NairaSummaryView {
  balance: number;
  account: { bankName: string; accountNumber: string; accountName: string } | null;
  kyc: NairaKycView;
  limits: NairaTierLimits;
  usedToday: { out: number; trade: number };
  modes: { accounts: NairaProviderInfo; kyc: NairaProviderInfo; desk: NairaProviderInfo };
  payoutsReady: boolean;
  tradeReady: boolean;
  canSimulateDeposit: boolean;
  recent: NairaOpView[];
}

/** A naira operation in the shared history. */
export interface NairaActivityView {
  kind: "naira";
  transferId: string;
  asset: "NGN";
  symbol: "NGN";
  opKind: NairaOpView["kind"];
  direction: "in" | "out";
  title: string;
  amountFormatted: string;
  status: "pending" | "confirmed" | "failed";
  at: string;
}

export interface NairaBankView {
  code: string;
  name: string;
}

export interface NairaBankResolution {
  bankCode: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
  ownName: boolean;
}

export interface NairaRecipientView extends PersonView {}

export interface TradeQuoteView {
  side: "buy" | "sell";
  asset: "USDC" | "BTC";
  rate: number;
  rateFormatted: string;
  naira: number;
  nairaFormatted: string;
  fee: number;
  feeFormatted: string;
  crypto: string;
  cryptoFormatted: string;
  expiresAt: string;
  provider: string;
}
