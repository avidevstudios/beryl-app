import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase I-3: a Sign-In with Ethereum nonce. Issued by the server for one
 * user and one address, valid for 10 minutes, and used at most once:
 * `usedAt` is set in the same atomic update that accepts it, so a signed
 * message can never be replayed. Rows stay until a day after expiry (TTL)
 * so a late replay still finds the nonce used rather than unknown.
 */
export interface IWalletLinkNonce extends Document {
  _id: Types.ObjectId;
  nonce: string;
  userId: Types.ObjectId;
  /** Lowercased. */
  address: string;
  chainId: number;
  /** The exact message the server built for the wallet to sign. */
  message: string;
  expiresAt: Date;
  usedAt?: Date;
  createdAt: Date;
}

const walletLinkNonceSchema = new Schema<IWalletLinkNonce>(
  {
    nonce: { type: String, required: true, unique: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    address: { type: String, required: true, lowercase: true },
    chainId: { type: Number, required: true },
    message: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

walletLinkNonceSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 24 * 60 * 60 });

export const WalletLinkNonce: Model<IWalletLinkNonce> = models.WalletLinkNonce || model<IWalletLinkNonce>("WalletLinkNonce", walletLinkNonceSchema);
