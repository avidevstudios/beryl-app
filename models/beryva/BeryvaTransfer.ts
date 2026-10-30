import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase I-5: one line of a person's transaction history: a transfer in or
 * out of their Beryva wallet (or out of a linked wallet through Beryl).
 *
 * Rows come from three places: a send made in Beryl (the sender's "out"
 * row, and the recipient's "in" row when the address belongs to another
 * Beryva wallet), and the server's reads of each chain (transfers made
 * anywhere else). One row per (user, network, hash, asset, direction), so
 * reading the chain again never adds a row twice.
 *
 * `counterpartyUserId`: the other person when they're on Beryl and either
 * picked through Beryl (username, chat) or findable by username, so their
 * name can be shown on the receipt.
 *
 * Phase I-6: a swap makes two rows, one per side (ETH out and USDC in, or
 * the other way round), each with `kind: "swap"` and both amounts in
 * `swap`. A swap's USDC approval makes one `kind: "approve"` row (nothing
 * moves; `amount` is the allowance).
 */
export type TransferStatus = "pending" | "confirmed" | "failed";

export interface IBeryvaTransfer extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  network: "sepolia" | "solana-devnet" | "bitcoin-signet";
  asset: "ETH" | "USDC" | "SOL" | "BTC";
  direction: "in" | "out";
  hash: string;
  fromAddress: string;
  toAddress: string;
  /** Base units, decimal string. */
  amount: string;
  /** Network fee in the network's coin, base units (outgoing only). */
  fee?: string | null;
  status: TransferStatus;
  confirmations: number;
  failureReason?: string | null;
  sendId?: Types.ObjectId | null;
  counterpartyUserId?: Types.ObjectId | null;
  source: "beryva" | "linked" | "chain";
  /** Phase I-6. Missing on I-5 rows, which are transfers. */
  kind?: "transfer" | "swap" | "approve" | "tip" | "purchase" | "p2p";
  /** Phase I-8: a P2P order this row belongs to (crypto locked in escrow, released, refunded). */
  p2p?: { orderId: Types.ObjectId; ref: string; label: string } | null;
  /** Phase W-2: a tip or paid-post purchase (`kind` "tip" or "purchase"): its payment and what it was for. */
  creator?: { paymentId: Types.ObjectId; label: string } | null;
  swap?: { from: "ETH" | "USDC"; to: "ETH" | "USDC"; amountIn: string; amountOut: string; final: boolean } | null;
  /** When it happened: the block time once known, otherwise when it was seen. */
  at: Date;
  /** Arrival notifications are sent once. */
  notifiedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const beryvaTransferSchema = new Schema<IBeryvaTransfer>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    network: { type: String, enum: ["sepolia", "solana-devnet", "bitcoin-signet"], required: true },
    asset: { type: String, enum: ["ETH", "USDC", "SOL", "BTC"], required: true },
    direction: { type: String, enum: ["in", "out"], required: true },
    hash: { type: String, required: true, maxlength: 128 },
    fromAddress: { type: String, required: true },
    toAddress: { type: String, required: true },
    amount: { type: String, required: true },
    fee: { type: String, default: null },
    status: { type: String, enum: ["pending", "confirmed", "failed"], required: true },
    confirmations: { type: Number, default: 0 },
    failureReason: { type: String, default: null, maxlength: 300 },
    sendId: { type: Schema.Types.ObjectId, ref: "BeryvaSend", default: null },
    counterpartyUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    source: { type: String, enum: ["beryva", "linked", "chain"], required: true },
    kind: { type: String, enum: ["transfer", "swap", "approve", "tip", "purchase", "p2p"], default: "transfer" },
    p2p: { type: new Schema({ orderId: { type: Schema.Types.ObjectId, required: true }, ref: String, label: String }, { _id: false }), default: null },
    creator: { type: new Schema({ paymentId: { type: Schema.Types.ObjectId, required: true }, label: { type: String, maxlength: 80 } }, { _id: false }), default: null },
    swap: {
      type: new Schema(
        { from: String, to: String, amountIn: String, amountOut: String, final: { type: Boolean, default: false } },
        { _id: false }
      ),
      default: null,
    },
    at: { type: Date, required: true },
    notifiedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

beryvaTransferSchema.index({ userId: 1, network: 1, hash: 1, asset: 1, direction: 1 }, { unique: true });
beryvaTransferSchema.index({ userId: 1, at: -1, _id: -1 });
beryvaTransferSchema.index({ userId: 1, asset: 1, at: -1, _id: -1 });
beryvaTransferSchema.index({ network: 1, hash: 1 });
beryvaTransferSchema.index({ sendId: 1 });

export const BeryvaTransfer: Model<IBeryvaTransfer> = models.BeryvaTransfer || model<IBeryvaTransfer>("BeryvaTransfer", beryvaTransferSchema);
