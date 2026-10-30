import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { koboToProviderAmount, providerAmountToKobo } from "@/lib/beryva/naira/money";
import {
  ProviderRejectedError,
  ProviderUnavailableError,
  type AccountsProvider,
  type BankAccountDetails,
  type BankView,
  type PayoutStatus,
  type ProviderDeposit,
  type WebhookEvent,
} from "@/server/beryva/naira/providers/types";

/**
 * Phase I-7: Monnify, for naira account numbers (reserved accounts),
 * deposits, the bank list, account name lookups and payouts. Owner
 * decision (2026-10-23). **Sandbox only**: the base URL is fixed to
 * Monnify's sandbox and can't be changed by a setting. Going live is the
 * "real naira" pause point and needs a code change, a licence review and
 * the owner's written go-ahead (docs/INTEGRATION_PLAN.md section 13).
 *
 * Settings (server-only): MONNIFY_API_KEY, MONNIFY_SECRET_KEY,
 * MONNIFY_CONTRACT_CODE, and for payouts MONNIFY_WALLET_ACCOUNT_NUMBER
 * (the sandbox wallet's account number from the Monnify dashboard).
 * MONNIFY_BANK_CODE picks the partner bank of new account numbers
 * (default 035, Wema Bank).
 *
 * Webhooks are signed with HMAC-SHA512 of the raw body under the secret
 * key (`monnify-signature`). A deposit is still asked of Monnify again
 * before it's credited.
 */
export const MONNIFY_SANDBOX_URL = "https://sandbox.monnify.com";

const TIMEOUT_MS = 12_000;
const LABEL = "Monnify";

export interface MonnifySettings {
  apiKey: string;
  secretKey: string;
  contractCode: string;
  walletAccountNumber: string | null;
  bankCode: string;
}

export function monnifySettings(): MonnifySettings | null {
  const apiKey = process.env.MONNIFY_API_KEY?.trim();
  const secretKey = process.env.MONNIFY_SECRET_KEY?.trim();
  const contractCode = process.env.MONNIFY_CONTRACT_CODE?.trim();
  if (!apiKey || !secretKey || !contractCode) return null;
  const wallet = process.env.MONNIFY_WALLET_ACCOUNT_NUMBER?.trim();
  const bank = process.env.MONNIFY_BANK_CODE?.trim();
  return {
    apiKey,
    secretKey,
    contractCode,
    walletAccountNumber: wallet && /^\d{10}$/.test(wallet) ? wallet : null,
    bankCode: bank && /^\d{3,6}$/.test(bank) ? bank : "035",
  };
}

interface MonnifyEnvelope<T> {
  requestSuccessful?: boolean;
  responseMessage?: string;
  responseCode?: string;
  responseBody?: T;
}

/** Monnify's "YYYY-MM-DD HH:mm:ss(.SSS)" times are Lagos time (UTC+1). */
export function monnifyTime(value: unknown): Date {
  if (typeof value !== "string") return new Date();
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(\.\d+)?/.exec(value);
  if (!m) {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? new Date() : d;
  }
  return new Date(`${m[1]}T${m[2]}${(m[3] ?? "").slice(0, 4)}+01:00`);
}

const PAYOUT_STATUS: Record<string, PayoutStatus> = {
  SUCCESS: "success",
  COMPLETED: "success",
  FAILED: "failed",
  REVERSED: "reversed",
  PENDING: "pending",
  IN_PROGRESS: "pending",
  PROCESSING: "pending",
  PENDING_AUTHORIZATION: "pending",
  AWAITING_PROCESSING: "pending",
};

export function payoutStatusOf(value: unknown): PayoutStatus {
  return typeof value === "string" ? (PAYOUT_STATUS[value.toUpperCase()] ?? "unknown") : "unknown";
}

interface MonnifyTransaction {
  transactionReference?: string;
  paymentReference?: string;
  amountPaid?: number | string;
  amount?: number | string;
  paymentStatus?: string;
  paidOn?: string;
  completedOn?: string;
  createdOn?: string;
  product?: { type?: string; reference?: string };
  accountReference?: string;
  paymentSourceInformation?: { accountName?: string; bankCode?: string }[];
}

export function depositFromMonnify(tx: MonnifyTransaction, accountReference?: string): ProviderDeposit | null {
  const amount = providerAmountToKobo(tx.amountPaid ?? tx.amount ?? "");
  const ref = tx.transactionReference;
  const account = tx.product?.reference ?? tx.accountReference ?? accountReference;
  if (!ref || amount === null || !account) return null;
  const source = tx.paymentSourceInformation?.[0];
  return {
    transactionReference: ref,
    accountReference: account,
    amount,
    paid: (tx.paymentStatus ?? "").toUpperCase() === "PAID",
    paidAt: monnifyTime(tx.paidOn ?? tx.completedOn ?? tx.createdOn),
    senderName: source?.accountName?.slice(0, 120) ?? null,
    senderBank: source?.bankCode ?? null,
  };
}

/** Monnify's webhook body → a provider-neutral event. Also used by the simulator, which sends the same shape. */
export function parseMonnifyWebhook(rawBody: string): WebhookEvent | null {
  let body: { eventType?: string; eventData?: Record<string, unknown> };
  try {
    body = JSON.parse(rawBody);
  } catch {
    return null;
  }
  const eventType = typeof body.eventType === "string" ? body.eventType.slice(0, 60) : null;
  const data = body.eventData;
  if (!eventType || !data || typeof data !== "object") return null;
  if (eventType === "SUCCESSFUL_TRANSACTION") {
    const tx = data as MonnifyTransaction;
    if (tx.product?.type === "RESERVED_ACCOUNT") {
      const deposit = depositFromMonnify(tx);
      if (deposit) return { type: "deposit", key: `tx:${deposit.transactionReference}`, eventType, deposit };
    }
  }
  if (eventType.endsWith("_DISBURSEMENT") && typeof data.reference === "string") {
    const status: PayoutStatus = eventType === "SUCCESSFUL_DISBURSEMENT" ? "success" : eventType === "REVERSED_DISBURSEMENT" ? "reversed" : eventType === "FAILED_DISBURSEMENT" ? "failed" : payoutStatusOf(data.status);
    return { type: "payout", key: `${eventType}:${data.reference}`, eventType, reference: data.reference.slice(0, 160), status };
  }
  return { type: "other", key: `${eventType}:${createHash("sha256").update(rawBody).digest("hex")}`, eventType };
}

export function monnifySignatureValid(rawBody: string, signature: string | null, secretKey: string): boolean {
  if (!signature || !/^[0-9a-f]{128}$/i.test(signature)) return false;
  const expected = createHmac("sha512", secretKey).update(rawBody, "utf8").digest();
  const given = Buffer.from(signature, "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function monnifyProvider(settings: MonnifySettings, fetcher: typeof fetch = fetch): AccountsProvider {
  let token: { value: string; expiresAt: number } | null = null;
  let bankCache: { banks: BankView[]; at: number } | null = null;

  async function call<T>(method: "GET" | "POST", path: string, body?: unknown, auth: "bearer" | "basic" = "bearer"): Promise<{ status: number; envelope: MonnifyEnvelope<T> }> {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (auth === "basic") headers.Authorization = `Basic ${Buffer.from(`${settings.apiKey}:${settings.secretKey}`).toString("base64")}`;
    else headers.Authorization = `Bearer ${await accessToken()}`;
    let res: Response;
    try {
      res = await fetcher(`${MONNIFY_SANDBOX_URL}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new ProviderUnavailableError(LABEL);
    }
    if (res.status >= 500) throw new ProviderUnavailableError(LABEL);
    if (res.status === 401 && auth === "bearer") token = null;
    const envelope = (await res.json().catch(() => ({}))) as MonnifyEnvelope<T>;
    return { status: res.status, envelope };
  }

  async function accessToken(): Promise<string> {
    if (token && token.expiresAt > Date.now() + 60_000) return token.value;
    const { status, envelope } = await call<{ accessToken?: string; expiresIn?: number }>("POST", "/api/v1/auth/login", undefined, "basic");
    const value = envelope.responseBody?.accessToken;
    if (status !== 200 || !value) throw new ProviderRejectedError(LABEL, "Monnify refused BitKorra's sandbox keys. Check MONNIFY_API_KEY and MONNIFY_SECRET_KEY.", "auth");
    token = { value, expiresAt: Date.now() + Math.max(60, envelope.responseBody?.expiresIn ?? 3000) * 1000 };
    return value;
  }

  const ok = <T>(r: { status: number; envelope: MonnifyEnvelope<T> }): T => {
    if (r.status >= 200 && r.status < 300 && r.envelope.requestSuccessful !== false && r.envelope.responseBody !== undefined) return r.envelope.responseBody;
    throw new ProviderRejectedError(LABEL, (r.envelope.responseMessage ?? "Monnify refused the request.").slice(0, 200), r.envelope.responseCode);
  };

  type Reserved = { accountReference: string; accounts?: { bankCode: string; bankName: string; accountNumber: string; accountName: string }[] };
  const details = (r: Reserved): BankAccountDetails => {
    const a = r.accounts?.[0];
    if (!a) throw new ProviderRejectedError(LABEL, "Monnify returned no account number.");
    return { accountReference: r.accountReference, bankName: a.bankName, bankCode: a.bankCode, accountNumber: a.accountNumber, accountName: a.accountName };
  };

  const provider: AccountsProvider = {
    info: { name: "monnify", label: LABEL, mode: "sandbox" },

    async createAccount(p) {
      const r = await call<Reserved>("POST", "/api/v2/bank-transfer/reserved-accounts", {
        accountReference: p.accountReference,
        accountName: p.name.slice(0, 60),
        currencyCode: "NGN",
        contractCode: settings.contractCode,
        customerEmail: p.email,
        customerName: p.name.slice(0, 60),
        getAllAvailableBanks: false,
        preferredBanks: [settings.bankCode],
      });
      if (r.status >= 200 && r.status < 300 && r.envelope.responseBody) return details(r.envelope.responseBody);
      // A retry after a lost answer: the account already exists under this reference.
      const existing = await provider.getAccount(p.accountReference);
      if (existing) return existing;
      return details(ok(r));
    },

    async getAccount(accountReference) {
      const r = await call<Reserved>("GET", `/api/v2/bank-transfer/reserved-accounts/${encodeURIComponent(accountReference)}`);
      if (r.status === 404 || r.status === 400 || r.status === 422) return null;
      return details(ok(r));
    },

    async listDeposits(accountReference, since) {
      const out: ProviderDeposit[] = [];
      for (let page = 0; page < 5; page++) {
        const r = await call<{ content?: MonnifyTransaction[]; last?: boolean }>(
          "GET",
          `/api/v1/bank-transfer/reserved-accounts/transactions?accountReference=${encodeURIComponent(accountReference)}&page=${page}&size=50`
        );
        const body = ok(r);
        let older = false;
        for (const tx of body.content ?? []) {
          const d = depositFromMonnify(tx, accountReference);
          if (!d) continue;
          if (d.paidAt < since) older = true;
          else out.push(d);
        }
        if (body.last !== false || older) break;
      }
      return out;
    },

    async getDeposit(transactionReference) {
      const r = await call<MonnifyTransaction>("GET", `/api/v2/transactions/${encodeURIComponent(transactionReference)}`);
      if (r.status === 404 || r.status === 400 || r.status === 422) return null;
      return depositFromMonnify(ok(r));
    },

    async banks() {
      if (bankCache && Date.now() - bankCache.at < 6 * 60 * 60 * 1000) return bankCache.banks;
      const list = ok(await call<{ name: string; code: string }[]>("GET", "/api/v1/banks"));
      const banks = list
        .filter((b) => typeof b.code === "string" && typeof b.name === "string")
        .map((b) => ({ code: b.code, name: b.name.trim() }))
        .sort((a, b) => a.name.localeCompare(b.name));
      bankCache = { banks, at: Date.now() };
      return banks;
    },

    async resolveAccount(bankCode, accountNumber) {
      const r = await call<{ accountName?: string }>("GET", `/api/v2/disbursements/account/validate?accountNumber=${encodeURIComponent(accountNumber)}&bankCode=${encodeURIComponent(bankCode)}`);
      if (r.status === 404 || r.status === 400 || r.status === 422) return null;
      const name = ok(r).accountName?.trim();
      return name ? { accountName: name.slice(0, 120) } : null;
    },

    async payout(p) {
      if (!settings.walletAccountNumber) throw new ProviderRejectedError(LABEL, "Payouts need MONNIFY_WALLET_ACCOUNT_NUMBER.", "no_wallet");
      const r = await call<{ status?: string; reference?: string }>("POST", "/api/v2/disbursements/single", {
        amount: Number(koboToProviderAmount(p.amount)),
        reference: p.reference,
        narration: p.narration.slice(0, 100),
        destinationBankCode: p.bankCode,
        destinationAccountNumber: p.accountNumber,
        destinationAccountName: p.accountName,
        currency: "NGN",
        sourceAccountNumber: settings.walletAccountNumber,
      });
      if (r.status >= 200 && r.status < 300 && r.envelope.responseBody) return { status: payoutStatusOf(r.envelope.responseBody.status) };
      // A repeated reference: it reached Monnify before. Ask where it stands instead of paying again.
      if (/duplicate|already exist/i.test(r.envelope.responseMessage ?? "")) return provider.payoutStatus(p.reference);
      if (r.status >= 400 && r.status < 500) return { status: "failed", reason: (r.envelope.responseMessage ?? "refused").slice(0, 80) };
      return { status: "unknown" };
    },

    async payoutStatus(reference) {
      const r = await call<{ status?: string }>("GET", `/api/v2/disbursements/single/summary?reference=${encodeURIComponent(reference)}`);
      if (r.status === 404 || r.envelope.responseCode === "D02") return { status: "unknown", reason: "not_found" };
      return { status: payoutStatusOf(ok(r).status) };
    },

    async walletBalance() {
      if (!settings.walletAccountNumber) return null;
      const r = await call<{ availableBalance?: number | string }>("GET", `/api/v2/disbursements/wallet-balance?accountNumber=${settings.walletAccountNumber}`);
      const v = ok(r).availableBalance;
      return v === undefined ? null : providerAmountToKobo(v);
    },

    verifyWebhook(rawBody, headers) {
      return monnifySignatureValid(rawBody, headers.get("monnify-signature"), settings.secretKey);
    },

    parseWebhook: parseMonnifyWebhook,

    payoutsReady: () => Boolean(settings.walletAccountNumber),
  };
  return provider;
}
