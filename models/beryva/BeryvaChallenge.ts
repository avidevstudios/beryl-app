import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase I-4: single-use, short-lived server challenges for the Beryva lock.
 *
 * - kind "challenge": random bytes the browser signs (device key, lock-proof
 *   key, or a passkey). `purpose` says what for; `usedAt` is set in the
 *   same atomic update that accepts it, so nothing can be replayed.
 * - kind "elevation": a fresh lock check that allows one sensitive step
 *   right after it (adding a passkey).
 * - kind "email_code": the email code for "start over" (only its hash).
 */
export interface IBeryvaChallenge extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  sessionId: Types.ObjectId;
  kind: "challenge" | "elevation" | "email_code";
  purpose: string;
  /** base64url random bytes (challenge), or the SHA-256 of the code (email_code). */
  value: string;
  deviceId?: string | null;
  /** Purpose-specific data, e.g. the PRF salt for a passkey being registered. */
  data?: Record<string, unknown> | null;
  attempts: number;
  expiresAt: Date;
  usedAt?: Date | null;
  createdAt: Date;
}

const beryvaChallengeSchema = new Schema<IBeryvaChallenge>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    sessionId: { type: Schema.Types.ObjectId, ref: "Session", required: true },
    kind: { type: String, enum: ["challenge", "elevation", "email_code"], required: true },
    purpose: { type: String, required: true, maxlength: 40 },
    value: { type: String, required: true },
    deviceId: { type: String, default: null },
    data: { type: Schema.Types.Mixed, default: null },
    attempts: { type: Number, required: true, default: 0 },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

beryvaChallengeSchema.index({ userId: 1, kind: 1, purpose: 1, createdAt: -1 });
beryvaChallengeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 24 * 60 * 60 });

export const BeryvaChallenge: Model<IBeryvaChallenge> = models.BeryvaChallenge || model<IBeryvaChallenge>("BeryvaChallenge", beryvaChallengeSchema);
