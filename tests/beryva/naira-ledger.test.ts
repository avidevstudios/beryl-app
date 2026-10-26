import { beforeAll, describe, expect, it } from "vitest";
import { Types } from "mongoose";
import { NairaJournal } from "@/models/beryva/naira/NairaJournal";
import { LEDGER, balanceOf, postJournal, trialBalance, userBalance } from "@/server/beryva/naira/ledger";
import { formatNaira, formatNairaPlain, koboToProviderAmount, parseNaira, providerAmountToKobo } from "@/lib/beryva/naira/money";
import { namesMatch } from "@/lib/beryva/naira/names";
import { bankPayoutFee, TIER_LIMITS } from "@/lib/beryva/naira/config";

// Phase I-7: the naira ledger: double entry, append-only, idempotent,
// balances from entries only, never below zero, also under concurrency.

beforeAll(async () => {
  await NairaJournal.createIndexes();
});

const user = () => new Types.ObjectId();
const deposit = (to: Types.ObjectId, amount: number, key = `dep-${new Types.ObjectId()}`) =>
  postJournal({ idempotencyKey: key, kind: "deposit", lines: [{ debit: LEDGER.bank("simulated"), credit: LEDGER.user(to), amount }] });

describe("postings", () => {
  it("every line is two balanced entries, and balances come from the entries", async () => {
    const a = user();
    const b = user();
    expect(await deposit(a, 10_000)).toMatchObject({ ok: true, reused: false });
    const t = await postJournal({ idempotencyKey: "t1", kind: "transfer", lines: [{ debit: LEDGER.user(a), credit: LEDGER.user(b), amount: 2_500 }] });
    expect(t.ok).toBe(true);
    expect(await userBalance(a)).toBe(7_500);
    expect(await userBalance(b)).toBe(2_500);
    // The bank account is an asset: it grows with the debit.
    expect(await balanceOf(LEDGER.bank("simulated"))).toBe(10_000);
    const tb = await trialBalance();
    expect(tb.debits).toBe(tb.credits);
    expect(tb.assets).toBe(tb.owed);
    expect(tb.journals).toBe(2);
  });

  it("the same idempotency key moves money once", async () => {
    const a = user();
    const first = await deposit(a, 5_000, "same-key");
    const second = await deposit(a, 5_000, "same-key");
    expect(first).toMatchObject({ ok: true, reused: false });
    expect(second).toMatchObject({ ok: true, reused: true });
    if (first.ok && second.ok) expect(second.journal._id.equals(first.journal._id)).toBe(true);
    expect(await userBalance(a)).toBe(5_000);
    // Even at the same moment.
    const b = user();
    const results = await Promise.all(Array.from({ length: 8 }, () => deposit(b, 1_000, "racing-key")));
    expect(results.filter((r) => r.ok && !r.reused)).toHaveLength(1);
    expect(await userBalance(b)).toBe(1_000);
  });

  it("refuses to take a person's balance below zero", async () => {
    const a = user();
    await deposit(a, 1_000);
    const r = await postJournal({ idempotencyKey: "over", kind: "transfer", lines: [{ debit: LEDGER.user(a), credit: LEDGER.user(user()), amount: 1_001 }] });
    expect(r).toEqual({ ok: false, reason: "insufficient" });
    expect(await userBalance(a)).toBe(1_000);
    expect(await NairaJournal.countDocuments({ idempotencyKey: "over" })).toBe(0);
  });

  it("counts a fee line against the same balance", async () => {
    const a = user();
    await deposit(a, 1_000);
    const r = await postJournal({
      idempotencyKey: "fee",
      kind: "payout",
      lines: [
        { debit: LEDGER.user(a), credit: LEDGER.payoutsInFlight, amount: 990 },
        { debit: LEDGER.user(a), credit: LEDGER.fees, amount: 25 },
      ],
    });
    expect(r).toEqual({ ok: false, reason: "insufficient" });
  });

  it("refuses bad lines: zero, fractions, negative, an account to itself, two people's balances debited", async () => {
    const a = user();
    const b = user();
    await deposit(a, 1_000);
    await deposit(b, 1_000);
    for (const lines of [
      [{ debit: LEDGER.user(a), credit: LEDGER.fees, amount: 0 }],
      [{ debit: LEDGER.user(a), credit: LEDGER.fees, amount: 1.5 }],
      [{ debit: LEDGER.user(a), credit: LEDGER.fees, amount: -5 }],
      [{ debit: LEDGER.user(a), credit: LEDGER.user(a), amount: 5 }],
      [
        { debit: LEDGER.user(a), credit: LEDGER.fees, amount: 5 },
        { debit: LEDGER.user(b), credit: LEDGER.fees, amount: 5 },
      ],
      [],
    ]) {
      expect(await postJournal({ idempotencyKey: `bad-${Math.random()}`, kind: "transfer", lines })).toEqual({ ok: false, reason: "invalid" });
    }
  });

  it("journals can't be edited or deleted through the app", async () => {
    const a = user();
    const r = await deposit(a, 1_000);
    if (!r.ok) throw new Error(r.reason);
    await expect(NairaJournal.updateOne({ _id: r.journal._id }, { $set: { "lines.0.amount": 9_999 } })).rejects.toThrow(/append-only/);
    await expect(NairaJournal.deleteOne({ _id: r.journal._id })).rejects.toThrow(/append-only/);
    await expect(NairaJournal.findOneAndUpdate({ _id: r.journal._id }, { $set: { kind: "transfer" } })).rejects.toThrow(/append-only/);
    r.journal.memo = "changed";
    await expect(r.journal.save()).rejects.toThrow(/append-only/);
    expect(await userBalance(a)).toBe(1_000);
  });

  it("a check inside the posting can refuse it", async () => {
    const a = user();
    await deposit(a, 5_000);
    const r = await postJournal({
      idempotencyKey: "checked",
      kind: "transfer",
      lines: [{ debit: LEDGER.user(a), credit: LEDGER.user(user()), amount: 100 }],
      check: async (balance) => (balance === 5_000 ? { code: "limit_daily", message: "over" } : null),
    });
    expect(r).toEqual({ ok: false, reason: "refused", code: "limit_daily", message: "over" });
  });
});

describe("concurrency", () => {
  it("racing debits can't spend the same naira twice", async () => {
    const a = user();
    await deposit(a, 100);
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) => postJournal({ idempotencyKey: `race-${i}`, kind: "transfer", lines: [{ debit: LEDGER.user(a), credit: LEDGER.user(user()), amount: 30 }] }))
    );
    expect(results.filter((r) => r.ok)).toHaveLength(3);
    expect(results.filter((r) => !r.ok).every((r) => !r.ok && r.reason === "insufficient")).toBe(true);
    expect(await userBalance(a)).toBe(10);
    // Every debit of the account took its own sequence number.
    const seqs = (await NairaJournal.find({ "guard.account": LEDGER.user(a) }).select("guard").lean()).map((j) => j.guard!.seq).sort((x, y) => x - y);
    expect(seqs).toEqual([1, 2, 3]);
  });

  it("credits arriving during debits are never lost", async () => {
    const a = user();
    await deposit(a, 50);
    await Promise.all([
      ...Array.from({ length: 5 }, (_, i) => postJournal({ idempotencyKey: `out-${i}`, kind: "transfer", lines: [{ debit: LEDGER.user(a), credit: LEDGER.fees, amount: 10 }] })),
      ...Array.from({ length: 5 }, () => deposit(a, 7)),
    ]);
    expect(await userBalance(a)).toBe(50 - 50 + 35);
    const tb = await trialBalance();
    expect(tb.assets).toBe(tb.owed);
  });

  it("a balance before a date only counts entries before it", async () => {
    const a = user();
    await postJournal({ idempotencyKey: "old", kind: "deposit", lines: [{ debit: LEDGER.bank("simulated"), credit: LEDGER.user(a), amount: 400 }], at: new Date("2026-01-01T10:00:00Z") });
    await deposit(a, 600);
    expect(await userBalance(a, { before: new Date("2026-02-01T00:00:00Z") })).toBe(400);
    expect(await userBalance(a)).toBe(1_000);
  });
});

describe("money and names", () => {
  it("parses naira to kobo without floating point", () => {
    expect(parseNaira("1,500.50")).toEqual({ ok: true, kobo: 150_050 });
    expect(parseNaira("₦0.07")).toEqual({ ok: true, kobo: 7 });
    expect(parseNaira("1500.5")).toEqual({ ok: true, kobo: 150_050 });
    expect(parseNaira("0").ok).toBe(false);
    expect(parseNaira("-5").ok).toBe(false);
    expect(parseNaira("1.234").ok).toBe(false);
    expect(parseNaira("abc").ok).toBe(false);
    expect(parseNaira("99999999999999999").ok).toBe(false);
  });

  it("reads providers' decimal amounts exactly", () => {
    expect(providerAmountToKobo(1500.5)).toBe(150_050);
    expect(providerAmountToKobo("0.07")).toBe(7);
    expect(providerAmountToKobo(0.1 + 0.2)).toBe(30);
    expect(providerAmountToKobo("12.345")).toBeNull();
    expect(providerAmountToKobo("12.3400")).toBe(1_234);
    expect(providerAmountToKobo("x")).toBeNull();
    expect(koboToProviderAmount(150_050)).toBe("1500.50");
    expect(koboToProviderAmount(7)).toBe("0.07");
  });

  it("formats naira, rounding nothing up", () => {
    expect(formatNaira(150_050)).toBe("₦1,500.50");
    expect(formatNaira(150_000)).toBe("₦1,500");
    expect(formatNaira(-2_500)).toBe("−₦25");
    expect(formatNairaPlain(150_000)).toBe("NGN 1,500.00");
  });

  it("matches bank names in any order, case and with business prefixes", () => {
    expect(namesMatch("Adaeze Okafor", "OKAFOR ADAEZE")).toBe(true);
    expect(namesMatch("Adaeze Chioma Okafor", "Okafor, Adaeze C.")).toBe(true);
    expect(namesMatch("Adaeze Okafor", "Aviwebstudios-Adaeze Okafor")).toBe(true);
    expect(namesMatch("Adaeze Okafor", "Adaeze Bello")).toBe(false);
    expect(namesMatch("Adaeze Okafor", "TUNDE BAKARE")).toBe(false);
    expect(namesMatch("", "Adaeze Okafor")).toBe(false);
  });

  it("the tier limits grow with each tier, and payout fees with the amount", () => {
    expect(TIER_LIMITS[1].dailyOut).toBeLessThan(TIER_LIMITS[2].dailyOut);
    expect(TIER_LIMITS[2].dailyOut).toBeLessThan(TIER_LIMITS[3].dailyOut);
    expect(TIER_LIMITS[1].trade).toBeNull();
    expect(TIER_LIMITS[2].trade).not.toBeNull();
    expect(TIER_LIMITS[0].dailyOut).toBe(0);
    expect(bankPayoutFee(500_000)).toBe(1_000);
    expect(bankPayoutFee(5_000_000)).toBe(2_500);
    expect(bankPayoutFee(5_000_001)).toBe(5_000);
  });
});
