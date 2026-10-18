import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase I-3: a person's Beryva (money area) account. Created when they open
 * Beryva and agree to the test network notice. `walletCount` is kept in step
 * with LinkedWallet rows so the 5-wallet limit can be checked and taken in
 * one atomic update (no two links can race past it).
 *
 * The separate Beryva lock (wallet PIN or passkey) arrives with the in-app
 * wallet in phase I-4.
 */
export interface IBeryvaAccount extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  openedAt: Date;
  /** Which test network notice they agreed to (lib/beryva/limits.ts TESTNET_NOTICE_VERSION), and when. */
  noticeVersion: string;
  noticeAcceptedAt: Date;
  walletCount: number;
  /**
   * Phase I-5: "Let people send to me by username" (Wallet security). On by
   * default: someone who types this person's @username sees their Beryva
   * address for the chosen network. Off: the username finds nothing.
   */
  sendByUsername: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const beryvaAccountSchema = new Schema<IBeryvaAccount>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    openedAt: { type: Date, required: true },
    noticeVersion: { type: String, required: true },
    noticeAcceptedAt: { type: Date, required: true },
    walletCount: { type: Number, required: true, default: 0, min: 0 },
    sendByUsername: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const BeryvaAccount: Model<IBeryvaAccount> = models.BeryvaAccount || model<IBeryvaAccount>("BeryvaAccount", beryvaAccountSchema);
