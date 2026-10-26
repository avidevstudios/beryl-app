import { randomInt } from "node:crypto";
import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { NairaJournal, type IJournalLine, type INairaJournal, type JournalKind } from "@/models/beryva/naira/NairaJournal";

/**
 * Phase I-7: posting to the naira ledger and reading balances from it
 * (models/beryva/naira/NairaJournal.ts explains the accounts).
 *
 * - Every posting has an idempotency key: posting the same key again
 *   returns the first journal and moves nothing.
 * - A balance is always the sum of its entries, never a stored number.
 * - A person's balance never goes below zero: a posting that debits it
 *   claims the account's next sequence number (unique), after checking the
 *   balance as of the sequence before. Racing postings retry, so two can't
 *   both spend the same naira. Extra checks (limits, velocity) run inside
 *   the same loop, so they're serialized per person too.
 */
export const LEDGER = {
  user: (userId: string | Types.ObjectId) => `liability:user:${userId.toString()}`,
  bank: (provider: string) => `asset:bank:${provider}`,
  cryptoDesk: (provider: string) => `asset:crypto_desk:${provider}`,
  payoutsInFlight: "liability:payouts_in_flight",
  tradesInFlight: "liability:trades_in_flight",
  fees: "income:fees",
  // Phase A-1: manual corrections from the admin console.
  adjustmentsIn: "expense:adjustments",
  adjustmentsOut: "income:adjustments",
} as const;

const USER_PREFIX = "liability:user:";

export function isUserAccount(account: string): boolean {
  return account.startsWith(USER_PREFIX);
}

export function userIdOfAccount(account: string): string | null {
  return isUserAccount(account) ? account.slice(USER_PREFIX.length) : null;
}

/** Assets (and Phase A-1 expenses) grow with debits; liabilities and income with credits. */
export function isDebitNormal(account: string): boolean {
  return account.startsWith("asset:") || account.startsWith("expense:");
}

export async function balanceOf(account: string, opts: { before?: Date } = {}): Promise<number> {
  await connectToDatabase();
  const at = opts.before ? { at: { $lt: opts.before } } : {};
  const [row] = await NairaJournal.aggregate<{ debits: number; credits: number }>([
    { $match: { $or: [{ "lines.debit": account }, { "lines.credit": account }], ...at } },
    { $unwind: "$lines" },
    {
      $group: {
        _id: null,
        debits: { $sum: { $cond: [{ $eq: ["$lines.debit", account] }, "$lines.amount", 0] } },
        credits: { $sum: { $cond: [{ $eq: ["$lines.credit", account] }, "$lines.amount", 0] } },
      },
    },
  ]);
  if (!row) return 0;
  return isDebitNormal(account) ? row.debits - row.credits : row.credits - row.debits;
}

export function userBalance(userId: string | Types.ObjectId, opts: { before?: Date } = {}): Promise<number> {
  return balanceOf(LEDGER.user(userId), opts);
}

/** What a journal's lines take out of an account (debits less credits to it), for a credit-normal account. */
export function netOut(lines: IJournalLine[], account: string): number {
  let out = 0;
  for (const l of lines) {
    if (l.debit === account) out += l.amount;
    if (l.credit === account) out -= l.amount;
  }
  return out;
}

export type PostFailure = { ok: false; reason: "insufficient" | "busy" | "invalid" } | { ok: false; reason: "refused"; code: string; message: string };
export type PostResult = { ok: true; journal: INairaJournal; reused: boolean } | PostFailure;

export interface PostInput {
  idempotencyKey: string;
  kind: JournalKind;
  lines: IJournalLine[];
  opId?: Types.ObjectId | null;
  memo?: string;
  at?: Date;
  /**
   * Runs before the posting, with the guarded balance, inside the retry
   * loop (so it's serialized with every other debit of that person).
   * Return a refusal to stop.
   */
  check?: (balance: number) => Promise<{ code: string; message: string } | null>;
}

const MAX_ATTEMPTS = 25;

function isDuplicate(err: unknown): { key: string } | null {
  const e = err as { code?: number; keyPattern?: Record<string, unknown> };
  if (e?.code !== 11000) return null;
  return { key: e.keyPattern && "idempotencyKey" in e.keyPattern ? "idempotencyKey" : "guard" };
}

function validLines(lines: IJournalLine[]): boolean {
  return lines.length > 0 && lines.every((l) => Number.isSafeInteger(l.amount) && l.amount > 0 && l.debit !== l.credit && l.debit.length > 0 && l.credit.length > 0);
}

/** The single person's account this posting takes money out of, if any. More than one is refused. */
function guardedAccount(lines: IJournalLine[]): string | null | "many" {
  const debited = new Set(lines.filter((l) => isUserAccount(l.debit) && netOut(lines, l.debit) > 0).map((l) => l.debit));
  if (debited.size > 1) return "many";
  return debited.size === 1 ? [...debited][0]! : null;
}

export async function postJournal(input: PostInput): Promise<PostResult> {
  await connectToDatabase();
  if (!validLines(input.lines)) return { ok: false, reason: "invalid" };
  const guard = guardedAccount(input.lines);
  if (guard === "many") return { ok: false, reason: "invalid" };

  const existing = await NairaJournal.findOne({ idempotencyKey: input.idempotencyKey });
  if (existing) return { ok: true, journal: existing, reused: true };

  const userIds = Array.from(
    new Set(input.lines.flatMap((l) => [userIdOfAccount(l.debit), userIdOfAccount(l.credit)]).filter((x): x is string => Boolean(x && Types.ObjectId.isValid(x))))
  ).map((id) => new Types.ObjectId(id));
  const base = { idempotencyKey: input.idempotencyKey, kind: input.kind, lines: input.lines, opId: input.opId ?? null, userIds, memo: input.memo ?? null, at: input.at ?? new Date() };

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    let guardField: { account: string; seq: number } | undefined;
    if (guard) {
      const last = await NairaJournal.findOne({ "guard.account": guard }).sort({ "guard.seq": -1 }).select("guard").lean();
      const seq = (last?.guard?.seq ?? 0) + 1;
      const balance = await balanceOf(guard);
      if (balance - netOut(input.lines, guard) < 0) return { ok: false, reason: "insufficient" };
      if (input.check) {
        const refused = await input.check(balance);
        if (refused) return { ok: false, reason: "refused", ...refused };
      }
      guardField = { account: guard, seq };
    } else if (input.check) {
      const refused = await input.check(0);
      if (refused) return { ok: false, reason: "refused", ...refused };
    }
    try {
      const journal = await NairaJournal.create(guardField ? { ...base, guard: guardField } : base);
      return { ok: true, journal, reused: false };
    } catch (err) {
      const dup = isDuplicate(err);
      if (!dup) throw err;
      if (dup.key === "idempotencyKey") {
        const again = await NairaJournal.findOne({ idempotencyKey: input.idempotencyKey });
        if (again) return { ok: true, journal: again, reused: true };
      }
      // Another posting took this sequence number: read again and retry.
      await new Promise((r) => setTimeout(r, 5 + randomInt(20 * (attempt + 1))));
    }
  }
  return { ok: false, reason: "busy" };
}

/**
 * Every account's balance, and the totals of all debit and all credit
 * entries (reconciliation). The two totals are equal and what Beryva holds
 * (assets) equals what it owes plus its fees, or the ledger is broken.
 */
export async function trialBalance(): Promise<{ journals: number; debits: number; credits: number; assets: number; owed: number; accounts: Map<string, number> }> {
  await connectToDatabase();
  const [journals, perAccount] = await Promise.all([
    NairaJournal.countDocuments({}),
    NairaJournal.aggregate<{ _id: string; debits: number; credits: number }>([
      { $unwind: "$lines" },
      {
        $facet: {
          d: [{ $group: { _id: "$lines.debit", debits: { $sum: "$lines.amount" } } }],
          c: [{ $group: { _id: "$lines.credit", credits: { $sum: "$lines.amount" } } }],
        },
      },
      { $project: { all: { $concatArrays: [{ $map: { input: "$d", in: { _id: "$$this._id", debits: "$$this.debits", credits: 0 } } }, { $map: { input: "$c", in: { _id: "$$this._id", debits: 0, credits: "$$this.credits" } } }] } } },
      { $unwind: "$all" },
      { $group: { _id: "$all._id", debits: { $sum: "$all.debits" }, credits: { $sum: "$all.credits" } } },
    ]),
  ]);
  const accounts = new Map<string, number>();
  let debits = 0;
  let credits = 0;
  let assets = 0;
  let owed = 0;
  for (const a of perAccount) {
    const balance = isDebitNormal(a._id) ? a.debits - a.credits : a.credits - a.debits;
    accounts.set(a._id, balance);
    debits += a.debits;
    credits += a.credits;
    if (isDebitNormal(a._id)) assets += balance;
    else owed += balance;
  }
  return { journals, debits, credits, assets, owed, accounts };
}
