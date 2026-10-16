import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase I-3: every wallet link and unlink, kept for security reviews and
 * support: who, when, which address, and from which device (the session,
 * its browser and system, and the IP). Never edited or deleted by the app.
 *
 * Phase I-4: also every security event of the in-app wallet and its lock
 * (setup, unlocks, wrong PINs, lockouts, showing the phrase, restores,
 * devices, passkeys, start over). For those, `chainId` and `address` are
 * empty and `deviceId` / `detail` say more.
 */
export const WALLET_AUDIT_ACTIONS = [
  "link",
  "unlink",
  "wallet_created",
  "unlock",
  "unlock_failed",
  "pin_locked",
  "pin_wiped",
  "show_phrase",
  "pin_changed",
  "device_added",
  "wallet_restored",
  "device_revoked",
  "passkey_added",
  "passkey_removed",
  "start_over_requested",
  "start_over_cancelled",
  "start_over_completed",
] as const;
export type WalletAuditAction = (typeof WALLET_AUDIT_ACTIONS)[number];

export interface IWalletAuditLog extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  action: WalletAuditAction;
  chainId?: number;
  /** Lowercased. */
  address?: string;
  /** Phase I-4: the Beryva device involved, if any. */
  deviceId?: string;
  /** Phase I-4: e.g. "passkey" or "pin", or how many wrong PINs. */
  detail?: string;
  sessionId?: Types.ObjectId;
  /** e.g. "Chrome on Windows" (from the session). */
  device?: string;
  ip?: string;
  at: Date;
}

const walletAuditLogSchema = new Schema<IWalletAuditLog>({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  action: { type: String, enum: WALLET_AUDIT_ACTIONS, required: true },
  chainId: { type: Number },
  address: { type: String, lowercase: true },
  deviceId: { type: String, maxlength: 64 },
  detail: { type: String, maxlength: 120 },
  sessionId: { type: Schema.Types.ObjectId, ref: "Session" },
  device: { type: String, maxlength: 120 },
  ip: { type: String, maxlength: 64 },
  at: { type: Date, required: true },
});

walletAuditLogSchema.index({ userId: 1, at: -1 });
walletAuditLogSchema.index({ address: 1, at: -1 });

export const WalletAuditLog: Model<IWalletAuditLog> = models.WalletAuditLog || model<IWalletAuditLog>("WalletAuditLog", walletAuditLogSchema);
