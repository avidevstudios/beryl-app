import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase I-7: Beryva's own naira ledger, double-entry.
 *
 * A journal is one atomic posting (a single document, so it's written all
 * at once or not at all). Each of its `lines` is one movement of `amount`
 * kobo, recorded as two balanced entries: a debit to `debit` and a credit
 * to `credit`. Journals are never edited or deleted (the hooks below
 * refuse it); a mistake is fixed by a new journal that reverses it.
 *
 * Accounts are strings with a class prefix:
 * - `asset:…` (debit-normal): money Beryva holds, e.g. `asset:bank:monnify`
 *   (cash at the accounts provider), `asset:crypto_desk:simulated` (naira
 *   owed by or to the crypto desk).
 * - `liability:…` (credit-normal): money Beryva owes, e.g.
 *   `liability:user:<userId>` (a person's naira balance),
 *   `liability:payouts_in_flight`, `liability:trades_in_flight`.
 * - `income:…` (credit-normal): `income:fees`; Phase A-1 `income:adjustments`
 *   (money taken back from a balance by a manual correction).
 * - `expense:…` (debit-normal, Phase A-1): `expense:adjustments` (money a
 *   manual correction added to a balance).
 * Balances are always derived from the entries (server/beryva/naira/ledger.ts).
 *
 * `guard` keeps user balances from going negative under concurrency: a
 * journal that debits a person's balance claims that account's next
 * sequence number, and the unique index lets only one journal claim it.
 * The writer checks the balance as of the previous sequence, so two
 * debits racing each other can't both pass.
 */
export const JOURNAL_KINDS = [
  "deposit",
  "transfer",
  "payout",
  "payout_settled",
  "payout_reversed",
  "buy",
  "buy_delivered",
  "buy_refund",
  "sell",
  // Phase A-1: a manual correction from the admin console (four-eyes), always balanced, with the request in `memo`.
  "adjustment",
] as const;
export type JournalKind = (typeof JOURNAL_KINDS)[number];

export interface IJournalLine {
  debit: string;
  credit: string;
  /** Kobo, a positive whole number. */
  amount: number;
}

export interface INairaJournal extends Document {
  _id: Types.ObjectId;
  idempotencyKey: string;
  kind: JournalKind;
  lines: IJournalLine[];
  guard?: { account: string; seq: number } | null;
  /** The operation this posting belongs to. */
  opId?: Types.ObjectId | null;
  /** People whose balances this touches (for statements). */
  userIds: Types.ObjectId[];
  memo?: string | null;
  at: Date;
}

const lineSchema = new Schema<IJournalLine>(
  {
    debit: { type: String, required: true, maxlength: 80 },
    credit: { type: String, required: true, maxlength: 80 },
    amount: {
      type: Number,
      required: true,
      validate: { validator: (v: number) => Number.isSafeInteger(v) && v > 0, message: "A journal line's amount must be a positive whole number of kobo." },
    },
  },
  { _id: false }
);

const nairaJournalSchema = new Schema<INairaJournal>({
  idempotencyKey: { type: String, required: true, maxlength: 160 },
  kind: { type: String, enum: JOURNAL_KINDS, required: true },
  lines: {
    type: [lineSchema],
    validate: {
      validator: (lines: IJournalLine[]) => lines.length > 0 && lines.every((l) => l.debit !== l.credit),
      message: "A journal needs at least one line, and a line can't move money from an account to itself.",
    },
  },
  guard: {
    type: new Schema({ account: { type: String, required: true, maxlength: 80 }, seq: { type: Number, required: true } }, { _id: false }),
    default: undefined,
  },
  opId: { type: Schema.Types.ObjectId, ref: "NairaOperation", default: null },
  userIds: [{ type: Schema.Types.ObjectId, ref: "User" }],
  memo: { type: String, maxlength: 200, default: null },
  at: { type: Date, required: true },
});

nairaJournalSchema.index({ idempotencyKey: 1 }, { unique: true });
nairaJournalSchema.index({ "guard.account": 1, "guard.seq": 1 }, { unique: true, partialFilterExpression: { "guard.seq": { $exists: true } } });
nairaJournalSchema.index({ "lines.debit": 1, at: 1 });
nairaJournalSchema.index({ "lines.credit": 1, at: 1 });
nairaJournalSchema.index({ userIds: 1, at: 1 });
nairaJournalSchema.index({ opId: 1 });

// Append-only: the app never changes or removes a journal.
const refuse = function () {
  throw new Error("Naira journals are append-only. Post a reversing journal instead.");
};
for (const op of ["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace", "deleteOne", "deleteMany", "findOneAndDelete"] as const) {
  nairaJournalSchema.pre(op, refuse);
}
nairaJournalSchema.pre("save", function (next) {
  if (!this.isNew) return next(new Error("Naira journals are append-only. Post a reversing journal instead."));
  next();
});

export const NairaJournal: Model<INairaJournal> = models.NairaJournal || model<INairaJournal>("NairaJournal", nairaJournalSchema);
