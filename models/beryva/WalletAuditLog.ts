import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase I-3: every wallet link and unlink, kept for security reviews and
 * support: who, when, which address, and from which device (the session,
 * its browser and system, and the IP). Never edited or deleted by the app.
 */
export interface IWalletAuditLog extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  action: "link" | "unlink";
  chainId: number;
  /** Lowercased. */
  address: string;
  sessionId?: Types.ObjectId;
  /** e.g. "Chrome on Windows" (from the session). */
  device?: string;
  ip?: string;
  at: Date;
}

const walletAuditLogSchema = new Schema<IWalletAuditLog>({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  action: { type: String, enum: ["link", "unlink"], required: true },
  chainId: { type: Number, required: true },
  address: { type: String, required: true, lowercase: true },
  sessionId: { type: Schema.Types.ObjectId, ref: "Session" },
  device: { type: String, maxlength: 120 },
  ip: { type: String, maxlength: 64 },
  at: { type: Date, required: true },
});

walletAuditLogSchema.index({ userId: 1, at: -1 });
walletAuditLogSchema.index({ address: 1, at: -1 });

export const WalletAuditLog: Model<IWalletAuditLog> = models.WalletAuditLog || model<IWalletAuditLog>("WalletAuditLog", walletAuditLogSchema);
