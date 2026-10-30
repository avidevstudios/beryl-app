import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import { mnemonicToEntropy } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { User } from "@/models/User";
import { NairaJournal } from "@/models/beryva/naira/NairaJournal";
import { NairaOperation } from "@/models/beryva/naira/NairaOperation";
import { setSendChainsForTests } from "@/server/beryva/send/chains";
import { setNairaProvidersForTests } from "@/server/beryva/naira/providers";
import { draftPayout, draftTransfer } from "@/server/beryva/naira/transfer.service";
import { LEDGER, postJournal } from "@/server/beryva/naira/ledger";
import { buildStatement, csvCell, downloadStatement, parseRange, pdfText, statementCsv, statementPdf } from "@/server/beryva/naira/statement.service";
import { FakeNetworks } from "@/tests/helpers/fake-chains";
import { confirmWithLock, nairaUser, useSimulatedNaira } from "@/tests/helpers/naira";

// Phase I-7: statements by date range, as CSV and PDF.

const phrase = (p: string) => mnemonicToEntropy(p, wordlist);
const JUNK = () => phrase("test test test test test test test test test test test junk");
const ABANDON = () => phrase("abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about");
const key = () => randomUUID().replace(/-/g, "");
const N = (naira: number) => naira * 100;
const today = () => new Date(Date.now() + 60 * 60 * 1000).toISOString().slice(0, 10);

beforeAll(async () => {
  await Promise.all([NairaJournal.createIndexes(), NairaOperation.createIndexes()]);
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

async function activeUser() {
  const alice = await nairaUser(JUNK(), { deposit: N(20_000) });
  await User.updateOne({ _id: alice.user._id }, { $set: { name: "Adaeze Okafor" } });
  const bob = await nairaUser(ABANDON());
  const t = await draftTransfer(alice.actor, { idempotencyKey: key(), username: bob.user.username, amount: N(1_500) });
  if (!t.ok) throw new Error(t.message);
  await confirmWithLock(alice, t.op);
  const p = await draftPayout(alice.actor, { idempotencyKey: key(), bankCode: "058", accountNumber: "0123456781", amount: N(4_000) });
  if (!p.ok) throw new Error(p.message);
  await confirmWithLock(alice, p.op);
  return { alice, bob };
}

describe("statements", () => {
  it("lists every entry on the balance with a running balance, opening and closing", async () => {
    const { alice, bob } = await activeUser();
    // An older deposit, before the statement's start.
    await postJournal({ idempotencyKey: "older", kind: "deposit", lines: [{ debit: LEDGER.bank("simulated"), credit: LEDGER.user(alice.user._id), amount: N(500) }], at: new Date("2026-01-05T09:00:00Z") });
    const range = parseRange({ from: "2026-02-01", to: today() })!;
    const st = await buildStatement(alice.userId, range.start, range.end);
    expect(st.opening).toBe(N(500));
    expect(st.rows.map((r) => [r.description, r.moneyIn, r.moneyOut])).toEqual([
      ["Deposit from Test Sender", N(20_000), 0],
      [`To @${bob.user.username} (BitKorra)`, 0, N(1_500)],
      ["Bank transfer to ADAEZE OKAFOR, Guaranty Trust Bank ending 6781", 0, N(4_000)],
      ["Bank transfer fee", 0, N(10)],
    ]);
    expect(st.rows.map((r) => r.balance)).toEqual([N(20_500), N(19_000), N(15_000), N(14_990)]);
    expect(st.closing).toBe(N(14_990));
    expect(st.totalIn - st.totalOut).toBe(st.closing - st.opening);
    expect(st.mode).toContain("No real money");

    const bobs = await buildStatement(bob.userId, range.start, range.end);
    expect(bobs.rows).toEqual([expect.objectContaining({ description: `From @${alice.user.username} (BitKorra)`, moneyIn: N(1_500) })]);
  });

  it("writes a CSV a spreadsheet can't be tricked by", async () => {
    const { alice } = await activeUser();
    const range = parseRange({ from: "2026-02-01", to: today() })!;
    const csv = statementCsv(await buildStatement(alice.userId, range.start, range.end));
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toContain("BitKorra statement");
    expect(lines).toContain("Date (WAT),Account,Description,Reference,Money in (NGN),Money out (NGN),Balance (NGN),Status");
    expect(csv).toContain(",NGN,Deposit from Test Sender,");
    expect(csv).toContain(",20000.00,,20000.00,completed");
    expect(csvCell("=HYPERLINK(\"x\")")).toBe("\"'=HYPERLINK(\"\"x\"\")\"");
    expect(csvCell("+2")).toBe("'+2");
    expect(csvCell("@cmd")).toBe("'@cmd");
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell(1500)).toBe("1500");
  });

  it("writes a real PDF, even with names the standard fonts can't draw", async () => {
    const { alice } = await activeUser();
    await User.updateOne({ _id: alice.user._id }, { $set: { name: "Ọlá Àdìgún ₦ 😀" } });
    const range = parseRange({ from: "2026-02-01", to: today() })!;
    const bytes = await statementPdf(await buildStatement(alice.userId, range.start, range.end));
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
    expect(doc.getTitle()).toBe("BitKorra statement");
    expect(pdfText("Ọlá ₦")).toBe("Ola ?");
  });

  it("pages long statements", async () => {
    const alice = await nairaUser(JUNK());
    for (let i = 0; i < 120; i++) await postJournal({ idempotencyKey: `d-${i}`, kind: "deposit", lines: [{ debit: LEDGER.bank("simulated"), credit: LEDGER.user(alice.user._id), amount: 100 + i }] });
    const range = parseRange({ from: "2026-02-01", to: today() })!;
    const doc = await PDFDocument.load(await statementPdf(await buildStatement(alice.userId, range.start, range.end)));
    expect(doc.getPageCount()).toBeGreaterThan(1);
  });

  it("checks the date range and downloads only for the unlocked owner", async () => {
    expect(parseRange({ from: "2026-03-10", to: "2026-03-01" })).toBeNull();
    expect(parseRange({ from: "2024-01-01", to: "2026-03-01" })).toBeNull();
    // An impossible day is refused, not rolled over into March.
    expect(parseRange({ from: "2026-02-30", to: "2026-03-01" })).toBeNull();
    const r = parseRange({ from: "2026-03-01", to: "2026-03-01" })!;
    expect(r.start.toISOString()).toBe("2026-02-28T23:00:00.000Z");
    expect(r.end.getTime() - r.start.getTime()).toBe(24 * 60 * 60 * 1000);
    const alice = await nairaUser(JUNK(), { deposit: N(1_000) });
    const csv = await downloadStatement(alice.actor, { from: "2026-02-01", to: today(), format: "csv" });
    expect(csv).toMatchObject({ ok: true, contentType: "text/csv; charset=utf-8", filename: expect.stringMatching(/^beryva-statement-2026-02-01-to-\d{4}-\d{2}-\d{2}\.csv$/) });
    const pdf = await downloadStatement(alice.actor, { from: "2026-02-01", to: today(), format: "pdf" });
    expect(pdf).toMatchObject({ ok: true, contentType: "application/pdf" });
    expect(await downloadStatement(alice.actor, { from: "2026-03-10", to: "2026-03-01", format: "csv" })).toMatchObject({ ok: false, reason: "bad_input" });
  });
});
