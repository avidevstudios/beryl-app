import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase I-4: one browser that holds a PIN slot for the Beryva wallet
 * (docs/beryva-key-design.md section 4.3).
 *
 * - `signingPublicKey`: the public half of the device's non-extractable
 *   ECDSA key E. Every PIN attempt is signed with it, so only this device
 *   can make one.
 * - `oprfKey`: this device's OPRF key, encrypted with
 *   BERYVA_OPRF_KEY_ENCRYPTION_KEY. Deleting it (10 wrong PINs, revoking the
 *   device) makes the PIN on this device useless for good, even for
 *   someone who knows it. `pendingOprfKey` is the next key during a PIN change.
 * - `failedAttempts`: PIN answers given without a lock proof since the last
 *   success. Every answer counts until the browser proves it opened the wallet.
 * - `sessionId`: the Beryl session that last used this device. Logging that
 *   session out from Settings, Devices revokes the device too.
 */
export interface EncryptedKey {
  iv: string;
  ct: string;
  tag: string;
}

export interface IBeryvaDevice extends Document {
  _id: Types.ObjectId;
  deviceId: string;
  userId: Types.ObjectId;
  label: string;
  signingPublicKey: string;
  /** "pending" during a new wallet's setup; "active" once it holds a slot. */
  status: "pending" | "active" | "revoked";
  /** Which wallet (its lock-proof key) this device's slot belongs to. */
  lockProofPublicKey?: string | null;
  sessionId?: Types.ObjectId;
  oprfKey?: EncryptedKey | null;
  pendingOprfKey?: EncryptedKey | null;
  /**
   * Phase I-5: the passkey gate (docs/beryva-key-design.md 4.2). A second
   * OPRF key for this device, answered only after a valid passkey
   * signature, never after a PIN guess. It opens the device's gate slot on
   * a device whose passkey has no PRF. Deleted with the device.
   */
  gateOprfKey?: EncryptedKey | null;
  gateSetAt?: Date | null;
  pinSetAt?: Date | null;
  failedAttempts: number;
  lastAttemptAt?: Date | null;
  /** The highest lockout stage already alerted (0, 5, 8 or 10). */
  alertLevel: number;
  pinDisabledAt?: Date | null;
  revokedAt?: Date | null;
  revokedReason?: "removed" | "session_revoked" | "start_over" | "replaced";
  lastUsedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const encryptedKey = new Schema<EncryptedKey>({ iv: String, ct: String, tag: String }, { _id: false });

const beryvaDeviceSchema = new Schema<IBeryvaDevice>(
  {
    deviceId: { type: String, required: true, unique: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    label: { type: String, required: true, maxlength: 120 },
    signingPublicKey: { type: String, required: true },
    status: { type: String, enum: ["pending", "active", "revoked"], required: true },
    lockProofPublicKey: { type: String, default: null },
    sessionId: { type: Schema.Types.ObjectId, ref: "Session" },
    oprfKey: { type: encryptedKey, default: null },
    pendingOprfKey: { type: encryptedKey, default: null },
    gateOprfKey: { type: encryptedKey, default: null },
    gateSetAt: { type: Date, default: null },
    pinSetAt: { type: Date, default: null },
    failedAttempts: { type: Number, required: true, default: 0, min: 0 },
    lastAttemptAt: { type: Date, default: null },
    alertLevel: { type: Number, required: true, default: 0 },
    pinDisabledAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
    revokedReason: { type: String, enum: ["removed", "session_revoked", "start_over", "replaced"] },
    lastUsedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

beryvaDeviceSchema.index({ userId: 1, status: 1 });
beryvaDeviceSchema.index({ sessionId: 1 });

export const BeryvaDevice: Model<IBeryvaDevice> = models.BeryvaDevice || model<IBeryvaDevice>("BeryvaDevice", beryvaDeviceSchema);
