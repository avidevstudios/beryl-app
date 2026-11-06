import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase I-4: an unlock grant. This Beryl session passed the Beryva lock
 * recently. Every Beryva money route checks it on the server. It ends after
 * 5 minutes without activity or 30 minutes in total (lib/beryva/limits.ts
 * LOCK_TIMINGS), on Lock, and with the session. Rows are cleaned up by a
 * TTL index after `expiresAt`; every check also compares the times itself.
 */
export interface IBeryvaUnlock extends Document {
  _id: Types.ObjectId;
  sessionId: Types.ObjectId;
  userId: Types.ObjectId;
  /** Phase DEMO: "demo" is a demo account's grant: no lock exists, it lasts until the account expires. */
  method: "pin" | "passkey" | "phrase" | "setup" | "demo";
  lastActiveAt: Date;
  expiresAt: Date;
  createdAt: Date;
}

const beryvaUnlockSchema = new Schema<IBeryvaUnlock>(
  {
    sessionId: { type: Schema.Types.ObjectId, ref: "Session", required: true, unique: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    method: { type: String, enum: ["pin", "passkey", "phrase", "setup", "demo"], required: true },
    lastActiveAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

beryvaUnlockSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const BeryvaUnlock: Model<IBeryvaUnlock> = models.BeryvaUnlock || model<IBeryvaUnlock>("BeryvaUnlock", beryvaUnlockSchema);
