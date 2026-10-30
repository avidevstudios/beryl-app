import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase W-2: one tip or one paid-post purchase, from the review to the
 * chain's answer. The money never passes through Beryl: it moves from the
 * payer's wallet to the creator's wallet in one transaction of Beryl Tips
 * (Solana devnet) or BerylTips / BerylPaidPosts (Sepolia).
 *
 * - `method: "beryva"`: paid from the Beryva wallet, through BeryvaSend rows
 *   (`sendIds`: the USDC approval on Sepolia when needed, then the payment)
 *   and the Beryva lock bound to each transaction.
 * - `method: "external"`: paid from Phantom or MetaMask; the person's wallet
 *   signs and sends, then the app reports the hash (`txHash`).
 * - Either way it's `confirmed` only once the program's or contract's own
 *   event in that transaction says so, with these exact parties and amount.
 *
 * The note stays in Beryl's database (shown to the creator), never on chain.
 */
export type CreatorPaymentStatus = "draft" | "pending" | "confirmed" | "failed" | "cancelled";

export interface ICreatorPayment extends Document {
  _id: Types.ObjectId;
  kind: "tip" | "purchase";
  payerUserId: Types.ObjectId;
  creatorUserId: Types.ObjectId;
  target: { type: "channel_post" | "community_post" | "profile"; id: string };
  paidPostId?: Types.ObjectId | null;
  chain: "solana" | "sepolia";
  asset: "SOL" | "ETH" | "USDC";
  /** Base units: the tip, or the price paid. */
  amount: string;
  /** The protocol fee, from the event (base units). */
  fee?: string | null;
  note?: string | null;
  /** Tips: the reference hash. Purchases: the on-chain post (Solana PDA or Sepolia key). Hex or base58. */
  reference: string;
  method: "beryva" | "external";
  payerAddress: string;
  creatorAddress: string;
  sendIds: Types.ObjectId[];
  idempotencyKey: string;
  txHash?: string | null;
  status: CreatorPaymentStatus;
  failureReason?: string | null;
  confirmedAt?: Date | null;
  lastCheckedAt?: Date | null;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const creatorPaymentSchema = new Schema<ICreatorPayment>(
  {
    kind: { type: String, enum: ["tip", "purchase"], required: true },
    payerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    creatorUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    target: {
      type: new Schema(
        { type: { type: String, enum: ["channel_post", "community_post", "profile"], required: true }, id: { type: String, required: true, maxlength: 40 } },
        { _id: false }
      ),
      required: true,
    },
    paidPostId: { type: Schema.Types.ObjectId, ref: "PaidPost", default: null },
    chain: { type: String, enum: ["solana", "sepolia"], required: true },
    asset: { type: String, enum: ["SOL", "ETH", "USDC"], required: true },
    amount: { type: String, required: true, maxlength: 80 },
    fee: { type: String, default: null, maxlength: 80 },
    note: { type: String, default: null, maxlength: 140 },
    reference: { type: String, required: true, maxlength: 70 },
    method: { type: String, enum: ["beryva", "external"], required: true },
    payerAddress: { type: String, required: true, maxlength: 64 },
    creatorAddress: { type: String, required: true, maxlength: 64 },
    sendIds: { type: [Schema.Types.ObjectId], default: [] },
    idempotencyKey: { type: String, required: true, maxlength: 64 },
    txHash: { type: String, default: null, maxlength: 100 },
    status: { type: String, enum: ["draft", "pending", "confirmed", "failed", "cancelled"], required: true },
    failureReason: { type: String, default: null, maxlength: 200 },
    confirmedAt: { type: Date, default: null },
    lastCheckedAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);
creatorPaymentSchema.index({ payerUserId: 1, idempotencyKey: 1 }, { unique: true });
// One confirmed payment per transaction and kind (a hash can't be claimed twice).
creatorPaymentSchema.index({ chain: 1, txHash: 1, kind: 1 }, { unique: true, partialFilterExpression: { txHash: { $type: "string" } } });
creatorPaymentSchema.index({ creatorUserId: 1, status: 1, createdAt: -1 });
creatorPaymentSchema.index({ payerUserId: 1, createdAt: -1 });
creatorPaymentSchema.index({ paidPostId: 1, payerUserId: 1, status: 1 });

export const CreatorPayment: Model<ICreatorPayment> = models.CreatorPayment || model<ICreatorPayment>("CreatorPayment", creatorPaymentSchema);
