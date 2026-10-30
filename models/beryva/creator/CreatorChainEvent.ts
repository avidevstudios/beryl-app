import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase W-2: the creator programs' own events, read from the chains on the
 * server (server/beryva/creator/indexer.ts): Beryl Tips' logs on Solana
 * devnet (devnet RPC) and BerylTips / BerylPaidPosts' logs on Sepolia
 * (Alchemy). The creator dashboard and the admin views are built from
 * these, so earnings are what the chain says, not what Beryl recorded.
 *
 * One row per event (`chain`, `txHash`, `index`); written once, never changed.
 */
export interface ICreatorChainEvent extends Document {
  _id: Types.ObjectId;
  chain: "solana" | "sepolia";
  txHash: string;
  /** The event's position in its transaction (Solana) or the log index (Sepolia). */
  index: number;
  name: "TipSent" | "PostPurchased" | "PostRegistered" | "PriceChanged" | "SalesStatusChanged";
  /** Tipper or buyer. */
  payer?: string | null;
  creator?: string | null;
  asset?: "SOL" | "ETH" | "USDC" | null;
  /** Tip amount or price (base units). */
  amount?: string | null;
  fee?: string | null;
  /** Tips: the reference. Post events: the on-chain post (PDA or key). */
  reference?: string | null;
  /** Post events: price changes and open/closed. */
  price?: string | null;
  open?: boolean | null;
  at: Date;
  createdAt: Date;
}

const creatorChainEventSchema = new Schema<ICreatorChainEvent>(
  {
    chain: { type: String, enum: ["solana", "sepolia"], required: true },
    txHash: { type: String, required: true, maxlength: 100 },
    index: { type: Number, required: true },
    name: { type: String, enum: ["TipSent", "PostPurchased", "PostRegistered", "PriceChanged", "SalesStatusChanged"], required: true },
    payer: { type: String, default: null, maxlength: 64 },
    creator: { type: String, default: null, maxlength: 64 },
    asset: { type: String, enum: ["SOL", "ETH", "USDC", null], default: null },
    amount: { type: String, default: null, maxlength: 80 },
    fee: { type: String, default: null, maxlength: 80 },
    reference: { type: String, default: null, maxlength: 70 },
    price: { type: String, default: null, maxlength: 80 },
    open: { type: Boolean, default: null },
    at: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
creatorChainEventSchema.index({ chain: 1, txHash: 1, index: 1 }, { unique: true });
creatorChainEventSchema.index({ creator: 1, at: -1 });
creatorChainEventSchema.index({ name: 1, at: -1 });

export const CreatorChainEvent: Model<ICreatorChainEvent> =
  models.CreatorChainEvent || model<ICreatorChainEvent>("CreatorChainEvent", creatorChainEventSchema);

/** Where each chain's event read has reached. */
export interface ICreatorIndexCursor extends Document {
  chain: "solana" | "sepolia";
  /** Solana: the newest signature already read. */
  solanaSignature?: string | null;
  /** Sepolia: the next block to read. */
  evmBlock?: string | null;
  lastRunAt?: Date | null;
  lastError?: string | null;
}

const cursorSchema = new Schema<ICreatorIndexCursor>({
  chain: { type: String, enum: ["solana", "sepolia"], required: true, unique: true },
  solanaSignature: { type: String, default: null, maxlength: 100 },
  evmBlock: { type: String, default: null, maxlength: 30 },
  lastRunAt: { type: Date, default: null },
  lastError: { type: String, default: null, maxlength: 300 },
});

export const CreatorIndexCursor: Model<ICreatorIndexCursor> =
  models.CreatorIndexCursor || model<ICreatorIndexCursor>("CreatorIndexCursor", cursorSchema);

/**
 * An on-chain access check, kept for ACCESS_CACHE_SECONDS so feeds and
 * media requests don't read the chain every time.
 */
export interface ICreatorAccessCache extends Document {
  paidPostId: Types.ObjectId;
  userId: Types.ObjectId;
  hasAccess: boolean;
  /** The wallet that holds the access record, when found. */
  address?: string | null;
  expiresAt: Date;
}

const accessCacheSchema = new Schema<ICreatorAccessCache>({
  paidPostId: { type: Schema.Types.ObjectId, required: true },
  userId: { type: Schema.Types.ObjectId, required: true },
  hasAccess: { type: Boolean, required: true },
  address: { type: String, default: null, maxlength: 64 },
  expiresAt: { type: Date, required: true },
});
accessCacheSchema.index({ paidPostId: 1, userId: 1 }, { unique: true });
accessCacheSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const CreatorAccessCache: Model<ICreatorAccessCache> =
  models.CreatorAccessCache || model<ICreatorAccessCache>("CreatorAccessCache", accessCacheSchema);
