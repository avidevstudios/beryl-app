import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase I-7: one naira operation, from review to its end. The ledger
 * (NairaJournal) holds the money; this holds what the person sees: the
 * status, the other side, the bank, the quote, the provider's reference.
 *
 * - `deposit`: a bank transfer into the person's naira account, made by
 *   the provider's webhook (or reconciliation). Born `completed`.
 * - `transfer`: to another Beryva user by @username, inside the ledger.
 * - `payout`: to a Nigerian bank account through the payouts provider.
 * - `buy`: naira for crypto. The crypto is delivered on its test network
 *   from Beryva's test treasury wallet (`trade.sendId`).
 * - `sell`: crypto for naira. The person sends the crypto to the treasury
 *   (`trade.sendId` is their send); naira is credited once it confirms.
 *
 * Statuses: `draft` (reviewed, `intentHash` waiting for the Beryva lock),
 * `confirming` (claimed by one confirm; an atomic change, so a double tap
 * can't run it twice), `processing` (with the provider or the network),
 * then `completed` or `failed`; `cancelled` when left before confirming.
 */
export type NairaOpKind = "deposit" | "transfer" | "payout" | "buy" | "sell";
export type NairaOpStatus = "draft" | "confirming" | "processing" | "completed" | "failed" | "cancelled";

export interface INairaOperation extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  idempotencyKey: string;
  kind: NairaOpKind;
  status: NairaOpStatus;
  /** Kobo: what moves (before the fee). For a buy, the naira spent; for a sell, the naira credited. */
  amount: number;
  /** Kobo. */
  fee: number;
  counterpartyUserId?: Types.ObjectId | null;
  bank?: {
    bankCode: string;
    bankName: string;
    accountNumber: string;
    accountName: string;
    /** The account's name matches the person's own name. */
    ownName: boolean;
  } | null;
  deposit?: { senderName?: string | null; senderBank?: string | null; paidAt?: Date | null } | null;
  trade?: {
    side: "buy" | "sell";
    asset: "USDC" | "BTC";
    /** Kobo per one whole coin. */
    rate: number;
    /** Base units of the coin, decimal string. */
    cryptoAmount: string;
    quoteId: string;
    quoteExpiresAt: Date;
    providerOrderId?: string | null;
    /** The on-chain leg: the treasury's delivery (buy) or the person's send to the treasury (sell). */
    sendId?: Types.ObjectId | null;
    /** Where the crypto goes: the person's Beryva wallet (buy) or the treasury (sell). */
    toAddress: string;
  } | null;
  note?: string | null;
  /** Which provider handles it ("monnify", "simulated", …). */
  provider: string;
  /** The provider's own reference (a deposit's transaction reference, a payout's reference). */
  providerRef?: string | null;
  /** What the Beryva lock check covers (server/beryva/naira/approval.ts). */
  intentHash?: string | null;
  /** The session that confirmed it (for the new-device cooling check and the audit log). */
  sessionId?: Types.ObjectId | null;
  failureReason?: string | null;
  expiresAt?: Date | null;
  /** When it went to the provider or the network (processing). */
  submittedAt?: Date | null;
  completedAt?: Date | null;
  lastCheckedAt?: Date | null;
  notifiedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const nairaOperationSchema = new Schema<INairaOperation>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    idempotencyKey: { type: String, required: true, maxlength: 160 },
    kind: { type: String, enum: ["deposit", "transfer", "payout", "buy", "sell"], required: true },
    status: { type: String, enum: ["draft", "confirming", "processing", "completed", "failed", "cancelled"], required: true },
    amount: { type: Number, required: true, min: 0 },
    fee: { type: Number, required: true, min: 0, default: 0 },
    counterpartyUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    bank: {
      type: new Schema(
        {
          bankCode: { type: String, required: true, maxlength: 16 },
          bankName: { type: String, required: true, maxlength: 120 },
          accountNumber: { type: String, required: true, maxlength: 10 },
          accountName: { type: String, required: true, maxlength: 120 },
          ownName: { type: Boolean, required: true },
        },
        { _id: false }
      ),
      default: null,
    },
    deposit: {
      type: new Schema({ senderName: { type: String, maxlength: 120 }, senderBank: { type: String, maxlength: 120 }, paidAt: Date }, { _id: false }),
      default: null,
    },
    trade: {
      type: new Schema(
        {
          side: { type: String, enum: ["buy", "sell"], required: true },
          asset: { type: String, enum: ["USDC", "BTC"], required: true },
          rate: { type: Number, required: true },
          cryptoAmount: { type: String, required: true },
          quoteId: { type: String, required: true, maxlength: 80 },
          quoteExpiresAt: { type: Date, required: true },
          providerOrderId: { type: String, default: null, maxlength: 120 },
          sendId: { type: Schema.Types.ObjectId, ref: "BeryvaSend", default: null },
          toAddress: { type: String, required: true, maxlength: 100 },
        },
        { _id: false }
      ),
      default: null,
    },
    note: { type: String, maxlength: 100, default: null },
    provider: { type: String, required: true, maxlength: 40 },
    providerRef: { type: String, default: null, maxlength: 160 },
    intentHash: { type: String, default: null, maxlength: 128 },
    sessionId: { type: Schema.Types.ObjectId, ref: "Session", default: null },
    failureReason: { type: String, default: null, maxlength: 80 },
    expiresAt: { type: Date, default: null },
    submittedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    lastCheckedAt: { type: Date, default: null },
    notifiedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

nairaOperationSchema.index({ userId: 1, idempotencyKey: 1 }, { unique: true });
nairaOperationSchema.index({ userId: 1, createdAt: -1, _id: -1 });
nairaOperationSchema.index({ counterpartyUserId: 1, kind: 1, createdAt: -1 });
nairaOperationSchema.index({ status: 1, kind: 1, lastCheckedAt: 1 });
nairaOperationSchema.index({ provider: 1, providerRef: 1 }, { unique: true, partialFilterExpression: { providerRef: { $type: "string" } } });
nairaOperationSchema.index({ "trade.sendId": 1 }, { partialFilterExpression: { "trade.sendId": { $type: "objectId" } } });

export const NairaOperation: Model<INairaOperation> = models.NairaOperation || model<INairaOperation>("NairaOperation", nairaOperationSchema);
