import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { connectToDatabase } from "@/lib/mongodb";
import { NairaAccount } from "@/models/beryva/naira/NairaAccount";
import { readPrices } from "@/server/beryva/prices/prices.service";
import { koboToProviderAmount } from "@/lib/beryva/naira/money";
import { MIN_TRADE, QUOTE_TTL_SECONDS, SIMULATED_DESK } from "@/lib/beryva/naira/config";
import { walletAsset } from "@/lib/beryva/networks";
import { parseMonnifyWebhook } from "@/server/beryva/naira/providers/monnify";
import type { AccountsProvider, BankView, CryptoDesk, DeskQuote, KycProvider, PayoutStatus, ProviderDeposit } from "@/server/beryva/naira/providers/types";

/**
 * Phase I-7: Beryva's own simulators, behind the same interfaces as the
 * real providers, and shown as "Simulated" on every screen. No money and
 * no identity data leave the server.
 *
 * Simulated bank (accounts and payouts), used when Monnify isn't set up
 * and in tests:
 * - Account numbers start with 99, at "Beryva Simulated Bank".
 * - Deposits come from "Simulate a deposit" (a signed webhook in
 *   Monnify's shape, so the real webhook path is what's tested).
 * - Name lookups: a Simulated Bank account gives its owner's name; any
 *   other 10-digit number ending in 0 doesn't exist; the rest give a
 *   fixed name per last digit.
 * - Payouts: an account number ending in 9 fails, one ending in 8 stays
 *   pending for 20 seconds, the rest succeed.
 *
 * Simulated KYC (until Dojah):
 * - A BVN or NIN ending in 0000 doesn't match the name; one ending in 9999
 *   isn't found; any other 11 digits pass with the name typed in.
 * - The selfie and the address document are checked by their hash only
 *   (neither is uploaded).
 *
 * Simulated crypto desk (until Busha): CoinGecko's NGN price of the real
 * coin, with a spread each way and a fee (SIMULATED_DESK).
 */
export const SIMULATED_BANK = { code: "999999", name: "BitKorra Simulated Bank" } as const;

const SIM_BANKS: BankView[] = [
  { code: "044", name: "Access Bank" },
  { code: "023", name: "Citibank Nigeria" },
  { code: "050", name: "Ecobank Nigeria" },
  { code: "011", name: "First Bank of Nigeria" },
  { code: "214", name: "First City Monument Bank" },
  { code: "058", name: "Guaranty Trust Bank" },
  { code: "50211", name: "Kuda Microfinance Bank" },
  { code: "50515", name: "Moniepoint Microfinance Bank" },
  { code: "999992", name: "OPay" },
  { code: "232", name: "Sterling Bank" },
  { code: "033", name: "United Bank for Africa" },
  { code: "035", name: "Wema Bank" },
  { code: "057", name: "Zenith Bank" },
  { code: SIMULATED_BANK.code, name: SIMULATED_BANK.name },
];

/** Made-up account holders for the simulated name lookup, by an account number's last digit. */
const SIM_NAMES = ["", "ADAEZE OKAFOR", "TUNDE BAKARE", "HAUWA BELLO", "CHIDI NWOSU", "FUNMI ADEYEMI", "IBRAHIM MUSA", "NGOZI EZE", "SEGUN OJO", "AMAKA OBI"];

/** The simulator's webhook secret: NAIRA_SIMULATOR_SECRET, or a fixed one outside production. */
export function simulatorSecret(): string | null {
  const configured = process.env.NAIRA_SIMULATOR_SECRET?.trim();
  if (configured && configured.length >= 16) return configured;
  return process.env.NODE_ENV === "production" ? null : "beryva-naira-simulator-development-secret";
}

export function signSimulated(rawBody: string, secret: string): string {
  return createHmac("sha512", secret).update(rawBody, "utf8").digest("hex");
}

export function simulatedAccountNumber(accountReference: string): string {
  const digits = BigInt(`0x${createHash("sha256").update(accountReference).digest("hex").slice(0, 15)}`) % 100_000_000n;
  return `99${digits.toString().padStart(8, "0")}`;
}

/** Deposits the simulator was asked to make, so a webhook can be checked against them like a real provider's. */
const simulatedDeposits = new Map<string, ProviderDeposit>();
const pendingPayouts = new Map<string, number>();

export function simulatedBank(): AccountsProvider {
  return {
    info: { name: "simulated", label: "BitKorra simulator", mode: "simulated" },

    async createAccount(p) {
      return { accountReference: p.accountReference, bankName: SIMULATED_BANK.name, bankCode: SIMULATED_BANK.code, accountNumber: simulatedAccountNumber(p.accountReference), accountName: p.name.toUpperCase().slice(0, 120) };
    },

    async getAccount(accountReference) {
      await connectToDatabase();
      const row = await NairaAccount.findOne({ provider: "simulated", accountReference }).lean();
      return row ? { accountReference, bankName: row.bankName, bankCode: row.bankCode, accountNumber: row.accountNumber, accountName: row.accountName } : null;
    },

    async listDeposits(accountReference, since) {
      return [...simulatedDeposits.values()].filter((d) => d.accountReference === accountReference && d.paidAt >= since);
    },

    async getDeposit(transactionReference) {
      return simulatedDeposits.get(transactionReference) ?? null;
    },

    async banks() {
      return SIM_BANKS;
    },

    async resolveAccount(bankCode, accountNumber) {
      if (!/^\d{10}$/.test(accountNumber) || !SIM_BANKS.some((b) => b.code === bankCode)) return null;
      if (bankCode === SIMULATED_BANK.code) {
        await connectToDatabase();
        const own = await NairaAccount.findOne({ provider: "simulated", accountNumber }).select("accountName").lean();
        return own ? { accountName: own.accountName } : null;
      }
      const name = SIM_NAMES[Number(accountNumber.slice(-1))];
      return name ? { accountName: name } : null;
    },

    async payout(p) {
      if (p.accountNumber.endsWith("9")) return { status: "failed", reason: "beneficiary_bank_unavailable" };
      if (p.accountNumber.endsWith("8")) {
        pendingPayouts.set(p.reference, Date.now());
        return { status: "pending" };
      }
      return { status: "success" };
    },

    async payoutStatus(reference) {
      const started = pendingPayouts.get(reference);
      if (started === undefined) return { status: "unknown" as PayoutStatus, reason: "not_found" };
      return { status: Date.now() - started >= 20_000 ? "success" : "pending" };
    },

    async walletBalance() {
      return null;
    },

    verifyWebhook(rawBody, headers) {
      const secret = simulatorSecret();
      const given = headers.get("monnify-signature");
      if (!secret || !given || !/^[0-9a-f]{128}$/i.test(given)) return false;
      const expected = Buffer.from(signSimulated(rawBody, secret), "hex");
      const buf = Buffer.from(given, "hex");
      return buf.length === expected.length && timingSafeEqual(buf, expected);
    },

    parseWebhook: parseMonnifyWebhook,

    payoutsReady: () => true,
  };
}

/** A simulated bank deposit, as the webhook body Monnify would send. */
export function simulatedDepositEvent(p: { accountReference: string; amount: number; senderName: string; senderBank?: string }): { rawBody: string; signature: string } | null {
  const secret = simulatorSecret();
  if (!secret) return null;
  const transactionReference = `SIMTX${Date.now()}${randomBytes(4).toString("hex").toUpperCase()}`;
  const paidAt = new Date();
  simulatedDeposits.set(transactionReference, {
    transactionReference,
    accountReference: p.accountReference,
    amount: p.amount,
    paid: true,
    paidAt,
    senderName: p.senderName,
    senderBank: p.senderBank ?? "058",
  });
  const lagos = new Date(paidAt.getTime() + 60 * 60 * 1000).toISOString().replace("T", " ").replace("Z", "");
  const rawBody = JSON.stringify({
    eventType: "SUCCESSFUL_TRANSACTION",
    eventData: {
      transactionReference,
      paymentReference: transactionReference,
      amountPaid: koboToProviderAmount(p.amount),
      totalPayable: koboToProviderAmount(p.amount),
      paidOn: lagos,
      paymentStatus: "PAID",
      paymentMethod: "ACCOUNT_TRANSFER",
      currency: "NGN",
      product: { type: "RESERVED_ACCOUNT", reference: p.accountReference },
      paymentSourceInformation: [{ accountName: p.senderName, bankCode: p.senderBank ?? "058", amountPaid: koboToProviderAmount(p.amount) }],
    },
  });
  return { rawBody, signature: signSimulated(rawBody, secret) };
}

const ref = (prefix: string) => `${prefix}_${randomBytes(9).toString("base64url")}`;
const titleCase = (s: string) => s.trim().toLowerCase().replace(/(^|[\s'-])\p{L}/gu, (m) => m.toUpperCase());

export function simulatedKyc(): KycProvider {
  return {
    info: { name: "simulated", label: "BitKorra simulator", mode: "simulated" },

    async verifyIdentity(p) {
      if (!/^\d{11}$/.test(p.number)) return { ok: false, reason: "not_found" };
      if (p.number.endsWith("9999")) return { ok: false, reason: "not_found" };
      if (p.number.endsWith("0000")) return { ok: false, reason: "no_match" };
      return { ok: true, ref: ref("simkyc"), legalName: { first: titleCase(p.firstName), last: titleCase(p.lastName), middle: p.middleName?.trim() ? titleCase(p.middleName) : null } };
    },

    async checkSelfie(p) {
      if (!/^[0-9a-f]{64}$/.test(p.imageSha256) || /^0+$/.test(p.imageSha256)) return { ok: false, reason: "unclear" };
      return { ok: true, ref: ref("simselfie") };
    },

    async checkAddress(p) {
      if (!/^[0-9a-f]{64}$/.test(p.documentSha256)) return { ok: false, reason: "unclear" };
      return { ok: true, ref: ref("simaddr") };
    },
  };
}

/** Whole coins × kobo per coin, in base units, rounded down. */
export function koboValue(crypto: bigint, decimals: number, rate: number): number {
  return Number((crypto * BigInt(rate)) / 10n ** BigInt(decimals));
}

export function cryptoForKobo(kobo: number, decimals: number, rate: number): bigint {
  return (BigInt(kobo) * 10n ** BigInt(decimals)) / BigInt(rate);
}

/** The fee on a trade's naira value. */
export function deskFee(naira: number): number {
  return Math.max(SIMULATED_DESK.minFee, Math.ceil((naira * SIMULATED_DESK.feeBps) / 10_000));
}

/** Prices older than this are too stale to trade on. */
const MAX_PRICE_AGE_MS = 60 * 60 * 1000;

export function simulatedDesk(prices: () => Promise<{ asset: string; ngn: number }[] | null> = defaultPrices): CryptoDesk {
  return {
    info: { name: "simulated", label: "BitKorra simulator", mode: "simulated" },

    async quote(p) {
      const list = await prices();
      const ngn = list?.find((x) => x.asset === p.asset)?.ngn;
      if (!ngn || !Number.isFinite(ngn) || ngn <= 0) return { ok: false, reason: "unavailable" };
      const mid = Math.floor(ngn * 100);
      const rate = p.side === "buy" ? Math.ceil((mid * (10_000 + SIMULATED_DESK.spreadBps)) / 10_000) : Math.floor((mid * (10_000 - SIMULATED_DESK.spreadBps)) / 10_000);
      const decimals = walletAsset(p.asset)!.decimals;
      let naira: number;
      let crypto: bigint;
      if (p.side === "buy") {
        naira = p.naira ?? 0;
        crypto = cryptoForKobo(naira, decimals, rate);
      } else {
        crypto = p.crypto ?? 0n;
        naira = koboValue(crypto, decimals, rate);
      }
      if (naira < MIN_TRADE || crypto <= 0n) return { ok: false, reason: "too_small" };
      const fee = deskFee(naira);
      if (p.side === "sell" && fee >= naira) return { ok: false, reason: "too_small" };
      const quote: DeskQuote = { quoteId: ref("simq"), side: p.side, asset: p.asset, rate, naira, fee, crypto, expiresAt: new Date(Date.now() + QUOTE_TTL_SECONDS * 1000) };
      return { ok: true, ...quote };
    },

    async placeOrder(q) {
      if (q.expiresAt.getTime() <= Date.now()) throw new Error("quote expired");
      return { orderId: ref("simord") };
    },
  };
}

async function defaultPrices(): Promise<{ asset: string; ngn: number }[] | null> {
  try {
    const view = await readPrices();
    if (Date.now() - new Date(view.updatedAt).getTime() > MAX_PRICE_AGE_MS) return null;
    return view.prices.map((p) => ({ asset: p.asset, ngn: p.ngn }));
  } catch {
    return null;
  }
}
