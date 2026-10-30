import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase W-2: a Channels or Community post its creator turned into a paid
 * post. The full media is no longer public:
 *
 * - each file is encrypted on the server (AES-256-GCM, a fresh key per
 *   file, wrapped with the server's content key) and pinned to IPFS as
 *   ciphertext (`media[].cid`); the original Cloudinary files are deleted;
 * - a blurred preview stays on Cloudinary for feeds (`preview`);
 * - the price lives on chain: Beryl Tips' Post account (Solana) or
 *   BerylPaidPosts' `posts[key]` (Sepolia), registered and changed from the
 *   creator's own wallet (`creatorAddress`, also where the money goes).
 *
 * The server hands decrypted media only to the creator and to people
 * whose wallet holds an on-chain access record (server/beryva/creator/access.ts).
 * That's server-gated with on-chain proof, not trustless: docs/beryva.md.
 *
 * `status`: "registering" until the chain has the post, then "active";
 * "failed" when registration failed (the creator can try again).
 * `price` and `open` mirror the chain (updated from its events).
 */
export interface IPaidMedia {
  cid: string;
  pinId: string;
  /** AES-GCM nonce (base64) and this file's key, wrapped with the server's content key (base64). */
  iv: string;
  wrappedKey: string;
  mime: string;
  /** Plaintext size in bytes. */
  size: number;
  kind: "photo" | "video";
  width?: number | null;
  height?: number | null;
  durationSeconds?: number | null;
}

export interface IPaidPost extends Document {
  _id: Types.ObjectId;
  postType: "channel_post" | "community_post";
  postId: Types.ObjectId;
  creatorUserId: Types.ObjectId;
  chain: "solana" | "sepolia";
  asset: "SOL" | "ETH" | "USDC";
  /** Base units. */
  price: string;
  open: boolean;
  creatorAddress: string;
  /** The 32-byte post id hash (hex, no 0x) used on chain. */
  onchainId: string;
  /** Solana: the Post PDA. Sepolia: the post key (0x…). */
  onchainKey: string;
  status: "registering" | "active" | "failed";
  registerSendId?: Types.ObjectId | null;
  registerTx?: string | null;
  media: IPaidMedia[];
  preview: { url: string; publicId: string } | null;
  sales: number;
  createdAt: Date;
  updatedAt: Date;
}

const paidMediaSchema = new Schema<IPaidMedia>(
  {
    cid: { type: String, required: true, maxlength: 100 },
    pinId: { type: String, required: true, maxlength: 100 },
    iv: { type: String, required: true, maxlength: 40 },
    wrappedKey: { type: String, required: true, maxlength: 200 },
    mime: { type: String, required: true, maxlength: 80 },
    size: { type: Number, required: true },
    kind: { type: String, enum: ["photo", "video"], required: true },
    width: { type: Number, default: null },
    height: { type: Number, default: null },
    durationSeconds: { type: Number, default: null },
  },
  { _id: false }
);

const paidPostSchema = new Schema<IPaidPost>(
  {
    postType: { type: String, enum: ["channel_post", "community_post"], required: true },
    postId: { type: Schema.Types.ObjectId, required: true },
    creatorUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    chain: { type: String, enum: ["solana", "sepolia"], required: true },
    asset: { type: String, enum: ["SOL", "ETH", "USDC"], required: true },
    price: { type: String, required: true, maxlength: 80 },
    open: { type: Boolean, default: true },
    creatorAddress: { type: String, required: true, maxlength: 64 },
    onchainId: { type: String, required: true, maxlength: 64 },
    onchainKey: { type: String, required: true, maxlength: 70 },
    status: { type: String, enum: ["registering", "active", "failed"], required: true },
    registerSendId: { type: Schema.Types.ObjectId, default: null },
    registerTx: { type: String, default: null, maxlength: 100 },
    media: { type: [paidMediaSchema], default: [] },
    preview: { type: new Schema({ url: String, publicId: String }, { _id: false }), default: null },
    sales: { type: Number, default: 0 },
  },
  { timestamps: true }
);
paidPostSchema.index({ postType: 1, postId: 1 }, { unique: true });
paidPostSchema.index({ chain: 1, onchainKey: 1 }, { unique: true });
paidPostSchema.index({ creatorUserId: 1, createdAt: -1 });

export const PaidPost: Model<IPaidPost> = models.PaidPost || model<IPaidPost>("PaidPost", paidPostSchema);
