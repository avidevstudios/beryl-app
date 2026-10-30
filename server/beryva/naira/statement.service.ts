import { Types } from "mongoose";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { NairaJournal } from "@/models/beryva/naira/NairaJournal";
import { NairaOperation, type INairaOperation } from "@/models/beryva/naira/NairaOperation";
import { BeryvaTransfer } from "@/models/beryva/BeryvaTransfer";
import { LEDGER, userBalance } from "@/server/beryva/naira/ledger";
import { nairaAccountOf } from "@/server/beryva/naira/account.service";
import { nairaModes } from "@/server/beryva/naira/providers";
import { failNaira, nairaAccess, nairaLimited, oid, type NairaFailure } from "@/server/beryva/naira/common";
import { fmtAsset } from "@/server/beryva/send/views";
import type { KeyActor } from "@/server/beryva/lock/lock.service";
import { formatNairaPlain } from "@/lib/beryva/naira/money";
import { walletAsset } from "@/lib/beryva/networks";

/**
 * Phase I-7: statements by date range, as CSV or PDF. The naira part is
 * read from the ledger (every entry on the person's balance, with the
 * opening and closing balance and a running balance); the crypto part
 * lists the Beryva wallet's transfers in the same days. Dates are Lagos
 * time (WAT, UTC+1). Every statement says it's a sandbox or simulated
 * statement with no real money.
 */
export const MAX_STATEMENT_DAYS = 366;
const WAT_OFFSET_MS = 60 * 60 * 1000;

export interface StatementRange {
  from: string;
  to: string;
}

export function parseRange(r: StatementRange): { start: Date; end: Date } | null {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  if (!re.test(r.from) || !re.test(r.to)) return null;
  const start = new Date(`${r.from}T00:00:00+01:00`);
  const endDay = new Date(`${r.to}T00:00:00+01:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(endDay.getTime()) || endDay < start) return null;
  // A real calendar day (no 30 February rolling into March).
  const day = (d: Date) => new Date(d.getTime() + WAT_OFFSET_MS).toISOString().slice(0, 10);
  if (day(start) !== r.from || day(endDay) !== r.to) return null;
  const end = new Date(endDay.getTime() + 24 * 60 * 60 * 1000);
  if ((end.getTime() - start.getTime()) / 86_400_000 > MAX_STATEMENT_DAYS) return null;
  return { start, end };
}

function watTime(d: Date): string {
  return new Date(d.getTime() + WAT_OFFSET_MS).toISOString().slice(0, 16).replace("T", " ");
}

export interface StatementRow {
  at: Date;
  description: string;
  reference: string;
  moneyIn: number;
  moneyOut: number;
  balance: number;
}

export interface CryptoRow {
  at: Date;
  asset: string;
  direction: "in" | "out";
  amount: string;
  status: string;
  hash: string;
}

export interface Statement {
  holder: string;
  account: { bankName: string; accountNumber: string } | null;
  start: Date;
  end: Date;
  opening: number;
  closing: number;
  totalIn: number;
  totalOut: number;
  rows: StatementRow[];
  crypto: CryptoRow[];
  mode: string;
  generatedAt: Date;
}

function describe(kind: string, line: { debit: string; credit: string }, me: string, op: INairaOperation | undefined, names: Map<string, string>): string {
  const toFees = line.credit === LEDGER.fees || line.debit === LEDGER.fees;
  const bank = op?.bank ? `${op.bank.accountName}, ${op.bank.bankName} ending ${op.bank.accountNumber.slice(-4)}` : "a bank account";
  const coins = op?.trade ? `${fmtAsset(op.trade.asset, op.trade.cryptoAmount, 8)} ${op.trade.asset}` : "crypto";
  switch (kind) {
    case "deposit":
      return op?.deposit?.senderName ? `Deposit from ${op.deposit.senderName}` : "Bank deposit";
    case "transfer": {
      const other = line.credit === me ? op?.userId.toString() : op?.counterpartyUserId?.toString();
      const who = other ? names.get(other) : undefined;
      return line.credit === me ? `From ${who ? `@${who}` : "a BitKorra user"} (BitKorra)` : `To ${who ? `@${who}` : "a BitKorra user"} (BitKorra)`;
    }
    case "payout":
      return toFees ? "Bank transfer fee" : `Bank transfer to ${bank}`;
    case "payout_reversed":
      return toFees ? "Bank transfer fee returned" : `Returned: bank transfer to ${bank}`;
    case "buy":
      return toFees ? "Buy fee" : `Bought ${coins}`;
    case "buy_refund":
      return toFees ? "Buy fee returned" : `Returned: buy of ${coins}`;
    case "sell":
      return `Sold ${coins}`;
    default:
      return kind;
  }
}

export async function buildStatement(userId: string, start: Date, end: Date): Promise<Statement> {
  await connectToDatabase();
  const me = LEDGER.user(userId);
  const meId = oid(userId);
  const [user, account, opening, journals, transfers] = await Promise.all([
    User.findById(meId).select("name").lean(),
    nairaAccountOf(userId),
    userBalance(meId, { before: start }),
    NairaJournal.find({ $or: [{ "lines.debit": me }, { "lines.credit": me }], at: { $gte: start, $lt: end } }).sort({ at: 1, _id: 1 }).lean(),
    BeryvaTransfer.find({ userId: meId, at: { $gte: start, $lt: end } }).sort({ at: 1, _id: 1 }).lean(),
  ]);
  const opIds = journals.map((j) => j.opId).filter((x): x is Types.ObjectId => Boolean(x));
  const ops = opIds.length ? await NairaOperation.find({ _id: { $in: opIds } }) : [];
  const byId = new Map(ops.map((o) => [o._id.toString(), o]));
  const people = Array.from(new Set(ops.flatMap((o) => [o.userId.toString(), o.counterpartyUserId?.toString()].filter((x): x is string => Boolean(x)))));
  const users = people.length ? await User.find({ _id: { $in: people.map((p) => new Types.ObjectId(p)) } }).select("username").lean() : [];
  const names = new Map(users.map((u) => [u._id.toString(), u.username]));

  let balance = opening;
  let totalIn = 0;
  let totalOut = 0;
  const rows: StatementRow[] = [];
  for (const j of journals) {
    const op = j.opId ? byId.get(j.opId.toString()) : undefined;
    for (const line of j.lines) {
      if (line.debit !== me && line.credit !== me) continue;
      const moneyIn = line.credit === me ? line.amount : 0;
      const moneyOut = line.debit === me ? line.amount : 0;
      balance += moneyIn - moneyOut;
      totalIn += moneyIn;
      totalOut += moneyOut;
      rows.push({ at: j.at, description: describe(j.kind, line, me, op, names), reference: (j.opId ?? j._id).toString(), moneyIn, moneyOut, balance });
    }
  }
  const crypto: CryptoRow[] = transfers
    .filter((t) => !(t.kind === "approve"))
    .map((t) => ({ at: t.at, asset: t.asset, direction: t.direction, amount: `${fmtAsset(t.asset, t.amount, walletAsset(t.asset)!.decimals)} ${t.asset}`, status: t.status, hash: t.hash }));
  const modes = nairaModes();
  return {
    holder: user?.name ?? "",
    account: account ? { bankName: account.bankName, accountNumber: account.accountNumber } : null,
    start,
    end,
    opening,
    closing: balance,
    totalIn,
    totalOut,
    rows,
    crypto,
    mode: `${modes.accounts.mode === "sandbox" ? `${modes.accounts.label} sandbox` : "Simulated"} statement. No real money.`,
    generatedAt: new Date(),
  };
}

/** A CSV cell. Text that a spreadsheet would run as a formula (= + - @, tab, return) is prefixed with a quote. */
export function csvCell(value: string | number): string {
  let s = String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const nairaCell = (kobo: number) => (kobo === 0 ? "" : (kobo / 100).toFixed(2));

export function statementCsv(st: Statement): string {
  const out: string[][] = [
    ["BitKorra statement", st.mode],
    ["Account holder", st.holder],
    ["Naira account", st.account ? `${st.account.bankName} ${st.account.accountNumber}` : "None"],
    ["Period (WAT)", `${watTime(st.start)} to ${watTime(st.end)}`],
    ["Opening balance (NGN)", (st.opening / 100).toFixed(2)],
    ["Closing balance (NGN)", (st.closing / 100).toFixed(2)],
    [],
    ["Date (WAT)", "Account", "Description", "Reference", "Money in (NGN)", "Money out (NGN)", "Balance (NGN)", "Status"],
    ...st.rows.map((r) => [watTime(r.at), "NGN", r.description, r.reference, nairaCell(r.moneyIn), nairaCell(r.moneyOut), (r.balance / 100).toFixed(2), "completed"]),
    ...st.crypto.map((c) => [watTime(c.at), c.asset, `${c.direction === "in" ? "Received" : "Sent"} ${c.amount} (test network)`, c.hash, "", "", "", c.status]),
  ];
  return out.map((row) => row.map((v) => csvCell(v)).join(",")).join("\r\n") + "\r\n";
}

/** pdf-lib's standard fonts only cover Windows-1252: drop accents and replace anything else. */
export function pdfText(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\x20-\x7e]/g, "?");
}

export async function statementPdf(st: Statement): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle("BitKorra statement");
  doc.setProducer("BitKorra");
  doc.setCreator("BitKorra");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.12, 0.12, 0.12);
  const muted = rgb(0.4, 0.4, 0.4);
  const warn = rgb(0.6, 0.3, 0);
  const W = 595;
  const H = 842;
  const M = 40;
  let page: PDFPage = doc.addPage([W, H]);
  let y = H - M;

  const text = (s: string, x: number, size = 9, f: PDFFont = font, color = ink) => page.drawText(pdfText(s), { x, y, size, font: f, color });
  const fit = (s: string, width: number, size = 9, f: PDFFont = font) => {
    let t = pdfText(s);
    if (f.widthOfTextAtSize(t, size) <= width) return t;
    while (t.length > 1 && f.widthOfTextAtSize(`${t}...`, size) > width) t = t.slice(0, -1);
    return `${t}...`;
  };
  const right = (s: string, xRight: number, size = 9, f: PDFFont = font) => page.drawText(pdfText(s), { x: xRight - f.widthOfTextAtSize(pdfText(s), size), y, size, font: f, color: ink });
  const newPage = () => {
    page = doc.addPage([W, H]);
    y = H - M;
  };
  const need = (h: number) => {
    if (y - h < M + 20) newPage();
  };

  text("BitKorra statement", M, 18, bold);
  y -= 20;
  text(st.mode, M, 10, bold, warn);
  y -= 22;
  text(`Account holder: ${st.holder}`, M, 10);
  y -= 14;
  text(`Naira account: ${st.account ? `${st.account.bankName} ${st.account.accountNumber}` : "none"}`, M, 10);
  y -= 14;
  text(`Period (WAT): ${watTime(st.start)} to ${watTime(st.end)}`, M, 10);
  y -= 20;
  text(`Opening balance: ${formatNairaPlain(st.opening)}`, M, 10, bold);
  text(`Money in: ${formatNairaPlain(st.totalIn)}`, M + 270, 10);
  y -= 14;
  text(`Closing balance: ${formatNairaPlain(st.closing)}`, M, 10, bold);
  text(`Money out: ${formatNairaPlain(st.totalOut)}`, M + 270, 10);
  y -= 24;

  const cols = { date: M, desc: M + 82, inR: M + 380, outR: M + 448, balR: W - M };
  const header = () => {
    text("Date (WAT)", cols.date, 8, bold, muted);
    text("Description", cols.desc, 8, bold, muted);
    right("In (NGN)", cols.inR, 8, bold);
    right("Out (NGN)", cols.outR, 8, bold);
    right("Balance (NGN)", cols.balR, 8, bold);
    y -= 6;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.5, color: muted });
    y -= 12;
  };
  text("Naira", M, 12, bold);
  y -= 16;
  header();
  if (st.rows.length === 0) {
    text("No naira movements in this period.", M, 9, font, muted);
    y -= 14;
  }
  for (const r of st.rows) {
    need(14);
    if (y === H - M) header();
    text(watTime(r.at), cols.date, 8);
    text(fit(r.description, cols.inR - cols.desc - 60, 8), cols.desc, 8);
    right(r.moneyIn ? (r.moneyIn / 100).toFixed(2) : "", cols.inR, 8);
    right(r.moneyOut ? (r.moneyOut / 100).toFixed(2) : "", cols.outR, 8);
    right((r.balance / 100).toFixed(2), cols.balR, 8);
    y -= 13;
  }

  y -= 14;
  need(60);
  text("Crypto (test networks, no real value)", M, 12, bold);
  y -= 16;
  if (st.crypto.length === 0) {
    text("No crypto transfers in this period.", M, 9, font, muted);
    y -= 14;
  }
  for (const c of st.crypto) {
    need(14);
    text(watTime(c.at), cols.date, 8);
    text(fit(`${c.direction === "in" ? "Received" : "Sent"} ${c.amount}, ${c.status}`, 250, 8), cols.desc, 8);
    text(fit(c.hash, W - M - (cols.desc + 260), 7), cols.desc + 260, 7, font, muted);
    y -= 13;
  }

  const pages = doc.getPages();
  pages.forEach((p, i) => {
    p.drawText(pdfText(`Generated ${watTime(st.generatedAt)} WAT. ${st.mode} Page ${i + 1} of ${pages.length}.`), { x: M, y: M - 10, size: 7, font, color: muted });
  });
  return doc.save();
}

export async function downloadStatement(actor: KeyActor, input: StatementRange & { format: "csv" | "pdf" }): Promise<{ ok: true; filename: string; contentType: string; body: Uint8Array | string } | NairaFailure> {
  const denied = await nairaLimited("statement", actor.userId);
  if (denied) return denied;
  const access = await nairaAccess(actor);
  if (access) return access;
  const range = parseRange(input);
  if (!range) return failNaira("bad_input", `Pick a start and end date, at most ${MAX_STATEMENT_DAYS} days apart.`);
  const st = await buildStatement(actor.userId, range.start, range.end);
  const filename = `beryva-statement-${input.from}-to-${input.to}.${input.format}`;
  if (input.format === "csv") return { ok: true, filename, contentType: "text/csv; charset=utf-8", body: statementCsv(st) };
  return { ok: true, filename, contentType: "application/pdf", body: await statementPdf(st) };
}
