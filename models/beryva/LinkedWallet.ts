import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase I-3: an outside wallet a person proved they own (Sign-In with
 * Ethereum). Beryl only stores the public address: never a private key or
 * recovery phrase, and it can't move anything from it, because every action
 * needs the owner's wallet to sign.
 *
 * One address belongs to one Beryl user (unique index on chainId + address).
 * At most one main wallet per user (partial unique index).
 */
export interface ILinkedWallet extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  chainId: number;
  /** Lowercased. */
  address: string;
  nickname?: string;
  isMain: boolean;
  /** "contract" when the signature was checked through the wallet's contract (EIP-1271). */
  signatureType: "eoa" | "contract";
  linkedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const linkedWalletSchema = new Schema<ILinkedWallet>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    chainId: { type: Number, required: true },
    address: { type: String, required: true, lowercase: true, match: /^0x[0-9a-f]{40}$/ },
    nickname: { type: String, maxlength: 32, trim: true },
    isMain: { type: Boolean, required: true, default: false },
    signatureType: { type: String, enum: ["eoa", "contract"], required: true },
    linkedAt: { type: Date, required: true },
  },
  { timestamps: true }
);

linkedWalletSchema.index({ chainId: 1, address: 1 }, { unique: true });
linkedWalletSchema.index({ userId: 1, linkedAt: 1 });
linkedWalletSchema.index({ userId: 1 }, { unique: true, partialFilterExpression: { isMain: true }, name: "one_main_wallet_per_user" });

export const LinkedWallet: Model<ILinkedWallet> = models.LinkedWallet || model<ILinkedWallet>("LinkedWallet", linkedWalletSchema);
