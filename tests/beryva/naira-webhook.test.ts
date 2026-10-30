import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createHmac } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NairaJournal } from "@/models/beryva/naira/NairaJournal";
import { NairaOperation } from "@/models/beryva/naira/NairaOperation";
import { NairaWebhookEvent } from "@/models/beryva/naira/NairaWebhookEvent";
import { NairaAccount } from "@/models/beryva/naira/NairaAccount";
import { Notification } from "@/models/Misc";
import { WalletAuditLog } from "@/models/beryva/WalletAuditLog";
import { setNairaProvidersForTests } from "@/server/beryva/naira/providers";
import { simulatedBank, simulatedDepositEvent } from "@/server/beryva/naira/providers/simulated";
import { MONNIFY_SANDBOX_URL, monnifyProvider, monnifySignatureValid, monnifyTime, parseMonnifyWebhook } from "@/server/beryva/naira/providers/monnify";
import { ingestWebhook } from "@/server/beryva/naira/webhook.service";
import { pullAccount } from "@/server/beryva/naira/account.service";
import { userBalance } from "@/server/beryva/naira/ledger";
import { reconcile } from "@/server/beryva/naira/reconcile.service";
import type { AccountsProvider, ProviderDeposit } from "@/server/beryva/naira/providers/types";
import { mnemonicToEntropy } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { nairaUser, useSimulatedNaira } from "@/tests/helpers/naira";
import { FakeNetworks } from "@/tests/helpers/fake-chains";
import { setSendChainsForTests } from "@/server/beryva/send/chains";

// Phase I-7: webhooks (signature, raw storage, processed once, replay
// safe), the Monnify sandbox adapter, and the "real naira" pause point.

const JUNK = () => mnemonicToEntropy("test test test test test test test test test test test junk", wordlist);
const SECRET = "monnify-test-secret-key";
const sign = (body: string, secret = SECRET) => createHmac("sha512", secret).update(body).digest("hex");

beforeAll(async () => {
  await Promise.all([NairaJournal.createIndexes(), NairaOperation.createIndexes(), NairaWebhookEvent.createIndexes(), NairaAccount.createIndexes(), Notification.createIndexes()]);
});

beforeEach(() => {
  vi.stubEnv("BERYVA_ENABLED", "true");
  setSendChainsForTests(new FakeNetworks().chains());
  useSimulatedNaira();
});

afterEach(() => {
  setSendChainsForTests(null);
  setNairaProvidersForTests(null);
  vi.unstubAllEnvs();
});

describe("Monnify webhook signatures and parsing", () => {
  const body = JSON.stringify({
    eventType: "SUCCESSFUL_TRANSACTION",
    eventData: { transactionReference: "MNFY|20261024|000123", amountPaid: 2500.5, paymentStatus: "PAID", paidOn: "2026-10-24 09:15:02.120", product: { type: "RESERVED_ACCOUNT", reference: "beryva-abc" }, paymentSourceInformation: [{ accountName: "ADA OBI", bankCode: "058" }] },
  });

  it("accepts only an HMAC-SHA512 of the exact raw body under the secret key", () => {
    expect(monnifySignatureValid(body, sign(body), SECRET)).toBe(true);
    expect(monnifySignatureValid(`${body} `, sign(body), SECRET)).toBe(false);
    expect(monnifySignatureValid(body, sign(body, "another-secret"), SECRET)).toBe(false);
    expect(monnifySignatureValid(body, null, SECRET)).toBe(false);
    expect(monnifySignatureValid(body, "abc", SECRET)).toBe(false);
  });

  it("reads deposits and payout events into provider-neutral events", () => {
    const e = parseMonnifyWebhook(body);
    expect(e).toMatchObject({ type: "deposit", key: "tx:MNFY|20261024|000123", deposit: { accountReference: "beryva-abc", amount: 250_050, paid: true, senderName: "ADA OBI" } });
    if (e?.type === "deposit") expect(e.deposit.paidAt.toISOString()).toBe("2026-10-24T08:15:02.120Z");
    expect(parseMonnifyWebhook(JSON.stringify({ eventType: "FAILED_DISBURSEMENT", eventData: { reference: "op1", status: "FAILED" } }))).toMatchObject({ type: "payout", reference: "op1", status: "failed" });
    expect(parseMonnifyWebhook(JSON.stringify({ eventType: "REVERSED_DISBURSEMENT", eventData: { reference: "op1" } }))).toMatchObject({ type: "payout", status: "reversed" });
    expect(parseMonnifyWebhook("not json")).toBeNull();
    expect(parseMonnifyWebhook(JSON.stringify({ eventType: "SETTLEMENT", eventData: {} }))).toMatchObject({ type: "other" });
    expect(monnifyTime("2026-10-24 00:30:00").toISOString()).toBe("2026-10-23T23:30:00.000Z");
  });
});

describe("ingesting webhooks", () => {
  it("credits a signed deposit once, stores the raw event, and ignores replays", async () => {
    const ctx = await nairaUser(JUNK());
    const account = await NairaAccount.findOne({ userId: ctx.user._id }).lean();
    const event = simulatedDepositEvent({ accountReference: account!.accountReference, amount: 1_000_000, senderName: "Ngozi Eze" })!;
    const headers = new Headers({ "monnify-signature": event.signature });
    expect(await ingestWebhook(simulatedBank(), event.rawBody, headers)).toEqual({ status: 200, result: "credited" });
    expect(await ingestWebhook(simulatedBank(), event.rawBody, headers)).toEqual({ status: 200, result: "duplicate" });
    // The same body replayed at once by several deliveries.
    const again = await Promise.all(Array.from({ length: 5 }, () => ingestWebhook(simulatedBank(), event.rawBody, headers)));
    expect(again.every((r) => r.result === "duplicate")).toBe(true);
    expect(await userBalance(ctx.user._id)).toBe(1_000_000);
    const stored = await NairaWebhookEvent.findOne({ provider: "simulated" }).lean();
    expect(stored).toMatchObject({ signatureValid: true, rawBody: event.rawBody, result: "credited", deliveries: 7 });
    expect(stored!.processedAt).toBeInstanceOf(Date);
    expect(await NairaOperation.countDocuments({ kind: "deposit", userId: ctx.user._id })).toBe(1);
    expect(await Notification.countDocuments({ userId: ctx.user._id, type: "beryva_payment", entityType: "naira_op" })).toBe(1);
    expect(await WalletAuditLog.countDocuments({ userId: ctx.user._id, action: "naira_deposit" })).toBe(1);
  });

  it("a bad signature is stored, answered 401 and never processed", async () => {
    const ctx = await nairaUser(JUNK());
    const account = await NairaAccount.findOne({ userId: ctx.user._id }).lean();
    const event = simulatedDepositEvent({ accountReference: account!.accountReference, amount: 50_000, senderName: "Mallory" })!;
    const tampered = event.rawBody.replace("500.00", "900000.00");
    expect(await ingestWebhook(simulatedBank(), tampered, new Headers({ "monnify-signature": event.signature }))).toEqual({ status: 401, result: "bad_signature" });
    expect(await ingestWebhook(simulatedBank(), event.rawBody, new Headers())).toEqual({ status: 401, result: "bad_signature" });
    expect(await userBalance(ctx.user._id)).toBe(0);
    const rows = await NairaWebhookEvent.find({ signatureValid: false }).lean();
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => !r.processedAt)).toBe(true);
  });

  it("a deposit the provider doesn't confirm, or confirms differently, isn't credited", async () => {
    const ctx = await nairaUser(JUNK());
    const account = await NairaAccount.findOne({ userId: ctx.user._id }).lean();
    const sim = simulatedBank();
    const lying: AccountsProvider = { ...sim, getDeposit: async (ref) => {
      const real = await sim.getDeposit(ref);
      return real ? { ...real, amount: real.amount - 1 } : null;
    } };
    const event = simulatedDepositEvent({ accountReference: account!.accountReference, amount: 20_000, senderName: "Tunde" })!;
    expect(await ingestWebhook(lying, event.rawBody, new Headers({ "monnify-signature": event.signature }))).toEqual({ status: 200, result: "mismatch" });
    const unknown: AccountsProvider = { ...sim, getDeposit: async () => null };
    const event2 = simulatedDepositEvent({ accountReference: account!.accountReference, amount: 20_000, senderName: "Tunde" })!;
    expect(await ingestWebhook(unknown, event2.rawBody, new Headers({ "monnify-signature": event2.signature }))).toEqual({ status: 200, result: "unverified" });
    expect(await userBalance(ctx.user._id)).toBe(0);
  });

  it("a deposit into an account BitKorra doesn't know is recorded, not credited", async () => {
    const event = simulatedDepositEvent({ accountReference: "beryva-nobody", amount: 20_000, senderName: "Tunde" })!;
    expect(await ingestWebhook(simulatedBank(), event.rawBody, new Headers({ "monnify-signature": event.signature }))).toEqual({ status: 200, result: "unknown_account" });
    expect(await NairaJournal.countDocuments({})).toBe(0);
  });

  it("the webhook, a pull and reconciliation together still credit a deposit once", async () => {
    const ctx = await nairaUser(JUNK());
    const account = await NairaAccount.findOne({ userId: ctx.user._id }).lean();
    const event = simulatedDepositEvent({ accountReference: account!.accountReference, amount: 75_000, senderName: "Hauwa" })!;
    await Promise.all([ingestWebhook(simulatedBank(), event.rawBody, new Headers({ "monnify-signature": event.signature })), pullAccount(simulatedBank(), account!), pullAccount(simulatedBank(), account!)]);
    const run = await reconcile("test");
    expect(run.ok).toBe(true);
    expect(await userBalance(ctx.user._id)).toBe(75_000);
    expect(await NairaJournal.countDocuments({ kind: "deposit" })).toBe(1);
  });

  it("a missed webhook is caught up by reconciliation", async () => {
    const ctx = await nairaUser(JUNK());
    const account = await NairaAccount.findOne({ userId: ctx.user._id }).lean();
    simulatedDepositEvent({ accountReference: account!.accountReference, amount: 12_300, senderName: "Segun" });
    expect(await userBalance(ctx.user._id)).toBe(0);
    const run = await reconcile("test");
    expect(run.provider.depositsCredited).toBe(1);
    expect(await userBalance(ctx.user._id)).toBe(12_300);
  });
});

describe("the Monnify sandbox adapter", () => {
  function fakeMonnify() {
    const calls: { url: string; method: string; body: unknown; auth: string | null }[] = [];
    const deposits: Record<string, unknown> = {};
    const fetcher = (async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      const auth = (init?.headers as Record<string, string>)?.Authorization ?? null;
      calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null, auth });
      const ok = (responseBody: unknown, status = 200) => new Response(JSON.stringify({ requestSuccessful: status < 300, responseMessage: status < 300 ? "success" : "failed", responseCode: status < 300 ? "0" : "99", responseBody }), { status });
      if (u.pathname === "/api/v1/auth/login") return ok({ accessToken: "tok-1", expiresIn: 3600 });
      if (u.pathname === "/api/v2/bank-transfer/reserved-accounts" && init?.method === "POST") {
        return ok({ accountReference: "beryva-u1", accounts: [{ bankCode: "035", bankName: "Wema bank", accountNumber: "4000000001", accountName: "Ada" }] });
      }
      if (u.pathname === "/api/v2/disbursements/account/validate") return u.searchParams.get("accountNumber") === "0000000000" ? new Response(JSON.stringify({ requestSuccessful: false, responseMessage: "Invalid account details supplied" }), { status: 404 }) : ok({ accountName: "ADA OBI", accountNumber: u.searchParams.get("accountNumber") });
      if (u.pathname === "/api/v2/disbursements/single") {
        const body = JSON.parse(String(init?.body));
        return body.reference === "dup" ? new Response(JSON.stringify({ requestSuccessful: false, responseMessage: "Duplicate reference" }), { status: 422 }) : ok({ status: "SUCCESS", reference: body.reference });
      }
      if (u.pathname === "/api/v2/disbursements/single/summary") return ok({ status: "PENDING" });
      if (u.pathname.startsWith("/api/v2/transactions/")) return deposits[decodeURIComponent(u.pathname.split("/").pop()!)] ? ok(deposits[decodeURIComponent(u.pathname.split("/").pop()!)]) : new Response("{}", { status: 404 });
      if (u.pathname === "/api/v1/banks") return ok([{ name: "Zenith Bank", code: "057" }, { name: "Access Bank", code: "044" }]);
      if (u.pathname === "/api/v2/disbursements/wallet-balance") return ok({ availableBalance: 1234.56 });
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;
    return { fetcher, calls, deposits };
  }
  const settings = { apiKey: "MK_TEST_X", secretKey: SECRET, contractCode: "123", walletAccountNumber: "1234567890", bankCode: "035" };

  it("talks only to the sandbox, logs in with Basic auth, then uses the bearer token", async () => {
    const m = fakeMonnify();
    const p = monnifyProvider(settings, m.fetcher);
    const acc = await p.createAccount({ accountReference: "beryva-u1", name: "Ada Obi", email: "ada@example.test" });
    expect(acc).toEqual({ accountReference: "beryva-u1", bankName: "Wema bank", bankCode: "035", accountNumber: "4000000001", accountName: "Ada" });
    expect(await p.resolveAccount("057", "0123456789")).toEqual({ accountName: "ADA OBI" });
    expect(await p.resolveAccount("057", "0000000000")).toBeNull();
    expect((await p.banks()).map((b) => b.name)).toEqual(["Access Bank", "Zenith Bank"]);
    expect(await p.walletBalance()).toBe(123_456);
    expect(m.calls.every((c) => c.url.startsWith("https://sandbox.monnify.com/"))).toBe(true);
    expect(m.calls[0]!.auth).toBe(`Basic ${Buffer.from(`MK_TEST_X:${SECRET}`).toString("base64")}`);
    expect(m.calls.slice(1).every((c) => c.auth === "Bearer tok-1")).toBe(true);
    expect(m.calls.filter((c) => c.url.endsWith("/api/v1/auth/login"))).toHaveLength(1);
    expect(m.calls.find((c) => c.method === "POST" && c.url.includes("reserved-accounts"))!.body).toMatchObject({ currencyCode: "NGN", contractCode: "123", preferredBanks: ["035"], getAllAvailableBanks: false });
  });

  it("sends payouts in naira from the sandbox wallet, and asks for the status of a repeated reference instead of paying again", async () => {
    const m = fakeMonnify();
    const p = monnifyProvider(settings, m.fetcher);
    expect(await p.payout({ reference: "op-1", amount: 150_050, bankCode: "057", accountNumber: "0123456789", accountName: "ADA OBI", narration: "Rent" })).toEqual({ status: "success" });
    expect(m.calls.find((c) => c.url.endsWith("/single"))!.body).toMatchObject({ amount: 1500.5, reference: "op-1", sourceAccountNumber: "1234567890", currency: "NGN" });
    expect(await p.payout({ reference: "dup", amount: 100, bankCode: "057", accountNumber: "0123456789", accountName: "ADA OBI", narration: "x" })).toEqual({ status: "pending" });
    expect(m.calls.at(-1)!.url).toContain("/single/summary?reference=dup");
  });

  it("without the wallet account number, payouts aren't offered", async () => {
    const p = monnifyProvider({ ...settings, walletAccountNumber: null }, fakeMonnify().fetcher);
    expect(p.payoutsReady()).toBe(false);
    await expect(p.payout({ reference: "x", amount: 100, bankCode: "057", accountNumber: "0123456789", accountName: "A", narration: "x" })).rejects.toThrow(/MONNIFY_WALLET_ACCOUNT_NUMBER/);
  });

  it("a provider that doesn't answer is 'unavailable', with no URL or key in the message", async () => {
    const p = monnifyProvider(settings, (async () => {
      throw new Error("ECONNRESET https://sandbox.monnify.com MK_TEST_X");
    }) as unknown as typeof fetch);
    const err = await p.banks().catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe("Couldn't reach Monnify. Try again in a minute.");
  });

  it("verifies a deposit against Monnify's own record", async () => {
    const m = fakeMonnify();
    m.deposits["MNFY|1"] = { transactionReference: "MNFY|1", amountPaid: "100.00", paymentStatus: "PAID", paidOn: "2026-10-24 10:00:00", product: { type: "RESERVED_ACCOUNT", reference: "beryva-u1" } };
    const p = monnifyProvider(settings, m.fetcher);
    expect(await p.getDeposit("MNFY|1")).toMatchObject({ amount: 10_000, accountReference: "beryva-u1", paid: true } satisfies Partial<ProviderDeposit>);
    expect(await p.getDeposit("MNFY|nope")).toBeNull();
  });
});

describe("the real naira pause point", () => {
  it("Monnify's base URL is its sandbox, and no live naira endpoint appears in the code", () => {
    expect(MONNIFY_SANDBOX_URL).toBe("https://sandbox.monnify.com");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(name)) files.push(p);
      }
    };
    for (const dir of ["server/beryva/naira", "lib/beryva/naira", "app/api/beryva/naira"]) walk(join(process.cwd(), dir));
    expect(files.length).toBeGreaterThan(10);
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      expect(text, f).not.toMatch(/https:\/\/api\.monnify\.com/);
      expect(text, f).not.toMatch(/api\.paystack\.co|api\.flutterwave\.com|api\.dojah\.io|api\.busha\.co/);
    }
  });
});
