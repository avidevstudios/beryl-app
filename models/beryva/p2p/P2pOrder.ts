import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase I-8: one P2P order and its escrow. The crypto moves only on chain
 * (Beryl Escrow on Solana devnet, BerylEscrow on Sepolia); Beryl's record
 * follows the escrow's own events:
 *
 *   awaiting_escrow  the order is open; the seller must fund the escrow within FUND_WITHIN_MINUTES
 *   escrowed         EscrowFunded seen: the buyer pays naira and taps "I've paid" (on chain)
 *   paid             MarkedPaid seen: the seller checks and releases
 *   disputed         DisputeOpened seen: an admin decides, and the arbiter key settles it
 *   released | refunded | cancelled | resolved_buyer | resolved_seller   EscrowSettled seen
 *   expired          the seller never funded it (nothing on chain)
 *
 * `orderId` is the 32-byte hash of this row's id used on chain; `escrowKey`
 * the Solana escrow PDA or the Sepolia key. Naira amounts are kobo, crypto
 * amounts base units.
 */
export type P2pOrderStatus =
  | "awaiting_escrow"
  | "escrowed"
  | "paid"
  | "disputed"
  | "released"
  | "refunded"
  | "cancelled"
  | "resolved_buyer"
  | "resolved_seller"
  | "expired";

export const P2P_OPEN_STATUSES: P2pOrderStatus[] = ["awaiting_escrow", "escrowed", "paid", "disputed"];
export const P2P_DONE_STATUSES: P2pOrderStatus[] = ["released", "resolved_buyer"];

export interface IP2pOrder extends Document {
  _id: Types.ObjectId;
  /** Short reference for people (P-XXXXXXXX). */
  ref: string;
  /** The taker's idempotency key: the same key gives back the same order. */
  idemKey: string;
  adId: Types.ObjectId;
  /** Whoever posted the ad. */
  makerId: Types.ObjectId;
  buyerId: Types.ObjectId;
  sellerId: Types.ObjectId;
  chain: "solana" | "sepolia";
  asset: "SOL" | "ETH" | "USDC";
  /** Base units of the coin. */
  amount: string;
  /** Kobo. */
  naira: number;
  /** Kobo per whole coin, fixed when the order opened. */
  price: number;
  method: "bank" | "naira_balance";
  /** The seller's bank account for "bank" (a copy, as it was when the order opened). */
  bank?: { bankName: string; accountNumber: string; accountName: string } | null;
  windowMinutes: number;
  terms: string;
  seller: { source: "beryva" | "external"; address: string };
  buyer: { source: "beryva" | "external"; address: string };
  orderId: string;
  escrowKey: string;
  /** The on-chain payment deadline (unix seconds), once funded. */
  deadline?: number | null;
  fundBy: Date;
  status: P2pOrderStatus;
  /** The Beryva naira transfer for "naira_balance" payments. */
  nairaOpId?: Types.ObjectId | null;
  nairaPaidAt?: Date | null;
  disputeId?: Types.ObjectId | null;
  /** On-chain transactions of each step. */
  txs: { step: string; hash: string; at: Date }[];
  /** BeryvaSend steps (the Beryva wallet), so the order page can follow them. */
  sendIds: Types.ObjectId[];
  fundedAt?: Date | null;
  paidAt?: Date | null;
  settledAt?: Date | null;
  ratings: { byBuyer?: { good: boolean; at: Date } | null; bySeller?: { good: boolean; at: Date } | null };
  createdAt: Date;
  updatedAt: Date;
}

const party = new Schema({ source: { type: String, enum: ["beryva", "external"], required: true }, address: { type: String, required: true, maxlength: 64 } }, { _id: false });
const rating = new Schema({ good: Boolean, at: Date }, { _id: false });

const p2pOrderSchema = new Schema<IP2pOrder>(
  {
    ref: { type: String, required: true, unique: true },
    idemKey: { type: String, required: true, unique: true, maxlength: 100 },
    adId: { type: Schema.Types.ObjectId, ref: "P2pAd", required: true },
    makerId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    buyerId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    sellerId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    chain: { type: String, enum: ["solana", "sepolia"], required: true },
    asset: { type: String, enum: ["SOL", "ETH", "USDC"], required: true },
    amount: { type: String, required: true, maxlength: 80 },
    naira: { type: Number, required: true },
    price: { type: Number, required: true },
    method: { type: String, enum: ["bank", "naira_balance"], required: true },
    bank: { type: new Schema({ bankName: String, accountNumber: String, accountName: String }, { _id: false }), default: null },
    windowMinutes: { type: Number, required: true },
    terms: { type: String, default: "" },
    seller: { type: party, required: true },
    buyer: { type: party, required: true },
    orderId: { type: String, required: true, maxlength: 64 },
    escrowKey: { type: String, required: true, maxlength: 70 },
    deadline: { type: Number, default: null },
    fundBy: { type: Date, required: true },
    status: { type: String, enum: ["awaiting_escrow", "escrowed", "paid", "disputed", "released", "refunded", "cancelled", "resolved_buyer", "resolved_seller", "expired"], required: true },
    nairaOpId: { type: Schema.Types.ObjectId, default: null },
    nairaPaidAt: { type: Date, default: null },
    disputeId: { type: Schema.Types.ObjectId, ref: "Dispute", default: null },
    txs: { type: [new Schema({ step: String, hash: String, at: Date }, { _id: false })], default: [] },
    sendIds: { type: [Schema.Types.ObjectId], default: [] },
    fundedAt: { type: Date, default: null },
    paidAt: { type: Date, default: null },
    settledAt: { type: Date, default: null },
    ratings: { type: new Schema({ byBuyer: { type: rating, default: null }, bySeller: { type: rating, default: null } }, { _id: false }), default: () => ({}) },
  },
  { timestamps: true }
);
p2pOrderSchema.index({ chain: 1, escrowKey: 1 }, { unique: true });
p2pOrderSchema.index({ buyerId: 1, status: 1, createdAt: -1 });
p2pOrderSchema.index({ sellerId: 1, status: 1, createdAt: -1 });
p2pOrderSchema.index({ adId: 1, status: 1 });
p2pOrderSchema.index({ status: 1, fundBy: 1 });

export const P2pOrder: Model<IP2pOrder> = models.P2pOrder || model<IP2pOrder>("P2pOrder", p2pOrderSchema);

/**
 * The order's private chat: the buyer, the seller, and system messages for
 * every step. Admins read it during a dispute (and the read is audited).
 */
export interface IP2pMessage extends Document {
  _id: Types.ObjectId;
  orderId: Types.ObjectId;
  /** Null for a system message. */
  senderId?: Types.ObjectId | null;
  text: string;
  createdAt: Date;
}

const p2pMessageSchema = new Schema<IP2pMessage>(
  {
    orderId: { type: Schema.Types.ObjectId, ref: "P2pOrder", required: true },
    senderId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    text: { type: String, required: true, maxlength: 1000 },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
p2pMessageSchema.index({ orderId: 1, createdAt: 1 });

export const P2pMessage: Model<IP2pMessage> = models.P2pMessage || model<IP2pMessage>("P2pMessage", p2pMessageSchema);

/**
 * Proof of payment (and anything else either side uploads on an order).
 * Private, like A-1 dispute evidence: kept in the database (never a public
 * CDN link), served only to the two sides and to admins. Copied into the
 * dispute case when one opens.
 */
export interface IP2pEvidence extends Document {
  _id: Types.ObjectId;
  orderId: Types.ObjectId;
  uploadedBy: Types.ObjectId;
  fileName: string;
  contentType: string;
  size: number;
  sha256: string;
  data: Buffer;
  createdAt: Date;
}

const p2pEvidenceSchema = new Schema<IP2pEvidence>(
  {
    orderId: { type: Schema.Types.ObjectId, ref: "P2pOrder", required: true },
    uploadedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    fileName: { type: String, required: true, maxlength: 120 },
    contentType: { type: String, required: true, maxlength: 60 },
    size: { type: Number, required: true },
    sha256: { type: String, required: true, match: /^[0-9a-f]{64}$/ },
    data: { type: Buffer, required: true, select: false },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
p2pEvidenceSchema.index({ orderId: 1, createdAt: 1 });

export const P2pEvidence: Model<IP2pEvidence> = models.P2pEvidence || model<IP2pEvidence>("P2pEvidence", p2pEvidenceSchema);

/** Where each chain's escrow event read has reached (the W-2 gap-free index, for the escrow). */
export interface IP2pIndexCursor extends Document {
  chain: "solana" | "sepolia";
  solanaSignature?: string | null;
  evmBlock?: string | null;
  lastRunAt?: Date | null;
  lastError?: string | null;
}

const cursorSchema = new Schema<IP2pIndexCursor>({
  chain: { type: String, enum: ["solana", "sepolia"], required: true, unique: true },
  solanaSignature: { type: String, default: null },
  evmBlock: { type: String, default: null },
  lastRunAt: { type: Date, default: null },
  lastError: { type: String, default: null, maxlength: 300 },
});

export const P2pIndexCursor: Model<IP2pIndexCursor> = models.P2pIndexCursor || model<IP2pIndexCursor>("P2pIndexCursor", cursorSchema);
