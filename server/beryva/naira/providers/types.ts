/**
 * Phase I-7: one interface per naira area, so a provider can be swapped
 * without touching the services:
 *
 * - AccountsProvider: a naira account number per person, deposits, the
 *   bank list, account name lookups and payouts to banks (Monnify's
 *   sandbox, or the local simulator).
 * - KycProvider: BVN or NIN, the selfie, proof of address (simulated
 *   until Dojah).
 * - CryptoDesk: naira for crypto and back (simulated until Busha, after
 *   company registration).
 *
 * `mode` is what the app shows on every naira screen: "sandbox" for a
 * provider's real test environment, "simulated" for Beryva's own
 * simulator. Nothing here ever reaches a provider's live environment
 * (the "real naira" pause point).
 */
export type ProviderMode = "sandbox" | "simulated";

export interface ProviderInfo {
  /** Stable key stored on rows ("monnify", "simulated", …). */
  name: string;
  /** Shown to people ("Monnify", "Beryva simulator"). */
  label: string;
  mode: ProviderMode;
}

/** A provider that didn't answer (timeout, 5xx). Messages never contain URLs or keys. */
export class ProviderUnavailableError extends Error {
  constructor(public providerLabel: string) {
    super(`Couldn't reach ${providerLabel}. Try again in a minute.`);
    this.name = "ProviderUnavailableError";
  }
}

/** A provider that answered no. `message` is the provider's own reason, safe to log (no PII). */
export class ProviderRejectedError extends Error {
  constructor(
    public providerLabel: string,
    message: string,
    public code?: string
  ) {
    super(message);
    this.name = "ProviderRejectedError";
  }
}

// ---------------------------------------------------------------------------
// Accounts and payouts

export interface BankAccountDetails {
  accountReference: string;
  bankName: string;
  bankCode: string;
  accountNumber: string;
  accountName: string;
}

export interface ProviderDeposit {
  /** The provider's unique reference for this payment. */
  transactionReference: string;
  /** Which naira account it was paid into. */
  accountReference: string;
  /** Kobo, what the sender paid. */
  amount: number;
  paid: boolean;
  paidAt: Date;
  senderName?: string | null;
  senderBank?: string | null;
}

export interface BankView {
  code: string;
  name: string;
}

export type PayoutStatus = "success" | "pending" | "failed" | "reversed" | "unknown";

export interface PayoutRequest {
  /** Beryva's reference: the operation id. The provider refuses a reference it has seen, so a retry can't pay twice. */
  reference: string;
  amount: number;
  bankCode: string;
  accountNumber: string;
  accountName: string;
  narration: string;
}

export type WebhookEvent =
  | { type: "deposit"; key: string; eventType: string; deposit: ProviderDeposit }
  | { type: "payout"; key: string; eventType: string; reference: string; status: PayoutStatus }
  | { type: "other"; key: string; eventType: string };

export interface AccountsProvider {
  info: ProviderInfo;
  createAccount(p: { accountReference: string; name: string; email: string }): Promise<BankAccountDetails>;
  getAccount(accountReference: string): Promise<BankAccountDetails | null>;
  /** Deposits into one account since a time (reconciliation and "check for deposits"). */
  listDeposits(accountReference: string, since: Date): Promise<ProviderDeposit[]>;
  /** One deposit, asked of the provider again (a webhook is never trusted on its own). */
  getDeposit(transactionReference: string): Promise<ProviderDeposit | null>;
  banks(): Promise<BankView[]>;
  /** The account's name at its bank, or null when there's no such account. */
  resolveAccount(bankCode: string, accountNumber: string): Promise<{ accountName: string } | null>;
  payout(p: PayoutRequest): Promise<{ status: PayoutStatus; reason?: string | null }>;
  payoutStatus(reference: string): Promise<{ status: PayoutStatus; reason?: string | null }>;
  /** The provider wallet's balance in kobo, when the provider tells it. */
  walletBalance(): Promise<number | null>;
  verifyWebhook(rawBody: string, headers: Headers): boolean;
  parseWebhook(rawBody: string): WebhookEvent | null;
  /** True when payouts can be made (Monnify needs its wallet account number). */
  payoutsReady(): boolean;
}

// ---------------------------------------------------------------------------
// KYC

export type IdentityMethod = "bvn" | "nin";

export interface IdentityRequest {
  method: IdentityMethod;
  /** 11 digits. Passed to the provider and forgotten: never stored or logged. */
  number: string;
  firstName: string;
  lastName: string;
  middleName?: string;
  /** YYYY-MM-DD. Passed to the provider and forgotten. */
  dateOfBirth: string;
}

export type KycCheck<T> = ({ ok: true; ref: string } & T) | { ok: false; reason: "no_match" | "not_found" | "unclear" | "unavailable" };

export interface KycProvider {
  info: ProviderInfo;
  verifyIdentity(p: IdentityRequest): Promise<KycCheck<{ legalName: { first: string; last: string; middle: string | null } }>>;
  /** The selfie against the identity check's photo. Only the image's hash leaves the browser in the simulator. */
  checkSelfie(p: { identityRef: string; imageSha256: string }): Promise<KycCheck<object>>;
  checkAddress(p: { line1: string; city: string; state: string; documentSha256: string; legalName: string }): Promise<KycCheck<object>>;
}

// ---------------------------------------------------------------------------
// Crypto to and from naira

export type TradeSide = "buy" | "sell";

export interface DeskQuote {
  quoteId: string;
  side: TradeSide;
  asset: "USDC" | "BTC";
  /** Kobo per one whole coin. */
  rate: number;
  /** Kobo: buy = naira spent before the fee; sell = naira the coins are worth before the fee. */
  naira: number;
  /** Kobo. Buy: added on top. Sell: taken off. */
  fee: number;
  /** Base units of the coin: what's bought, or what's sold. */
  crypto: bigint;
  expiresAt: Date;
}

export type DeskQuoteResult = ({ ok: true } & DeskQuote) | { ok: false; reason: "unavailable" | "too_small" | "too_large" };

export interface CryptoDesk {
  info: ProviderInfo;
  /** Buy: `naira` is what to spend (before the fee). Sell: `crypto` is what to sell. */
  quote(p: { side: TradeSide; asset: "USDC" | "BTC"; naira?: number; crypto?: bigint }): Promise<DeskQuoteResult>;
  /** Takes the order at a quote that hasn't expired. */
  placeOrder(q: DeskQuote): Promise<{ orderId: string }>;
}
