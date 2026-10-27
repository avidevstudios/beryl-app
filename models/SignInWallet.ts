import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase W-1: a wallet that can sign someone in to Beryl, with no email
 * (Sign-In with Ethereum or Sign-In with Solana). One wallet belongs to at
 * most one account (unique on chain and address). Separate from Beryva's
 * linked wallets (models/beryva/LinkedWallet.ts), which are for money:
 * signing in with a wallet doesn't open Beryva, and linking a wallet to
 * Beryva doesn't let it sign in.
 *
 * Beryl only stores the public address. It can't move anything from it.
 */
export type SignInChain = "ethereum" | "solana";

export interface ISignInWallet extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  chain: SignInChain;
  /** Ethereum: lowercased hex. Solana: base58 as is (it's case-sensitive). */
  address: string;
  /** Plain wallets ("eoa") or smart-contract wallets checked on chain (EIP-1271). Solana: always "eoa". */
  kind: "eoa" | "contract";
  addedAt: Date;
  lastUsedAt?: Date | null;
}

const signInWalletSchema = new Schema<ISignInWallet>({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  chain: { type: String, enum: ["ethereum", "solana"], required: true },
  address: { type: String, required: true, maxlength: 64 },
  kind: { type: String, enum: ["eoa", "contract"], default: "eoa" },
  addedAt: { type: Date, required: true },
  lastUsedAt: { type: Date, default: null },
});
signInWalletSchema.index({ chain: 1, address: 1 }, { unique: true });
signInWalletSchema.index({ userId: 1 });

export const SignInWallet: Model<ISignInWallet> = models.SignInWallet || model<ISignInWallet>("SignInWallet", signInWalletSchema);

/**
 * A single-use nonce for a wallet sign-in or for adding a sign-in wallet
 * (the I-3 rules: 10 minutes, used once in the same atomic update that
 * accepts it, the exact message stored). `purpose` keeps the two apart: a
 * message signed to add a wallet can't sign anyone in, and the other way
 * round.
 */
export interface IWalletAuthNonce extends Document {
  _id: Types.ObjectId;
  nonce: string;
  purpose: "signin" | "link";
  chain: SignInChain;
  address: string;
  /** For "link": the signed-in account adding the wallet. */
  userId?: Types.ObjectId | null;
  message: string;
  expiresAt: Date;
  usedAt?: Date | null;
  createdAt: Date;
}

const walletAuthNonceSchema = new Schema<IWalletAuthNonce>(
  {
    nonce: { type: String, required: true, unique: true },
    purpose: { type: String, enum: ["signin", "link"], required: true },
    chain: { type: String, enum: ["ethereum", "solana"], required: true },
    address: { type: String, required: true, maxlength: 64 },
    userId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    message: { type: String, required: true, maxlength: 2000 },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
// Kept a day past expiry so a late replay finds the nonce used, not unknown.
walletAuthNonceSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 24 * 60 * 60 });

export const WalletAuthNonce: Model<IWalletAuthNonce> = models.WalletAuthNonce || model<IWalletAuthNonce>("WalletAuthNonce", walletAuthNonceSchema);
