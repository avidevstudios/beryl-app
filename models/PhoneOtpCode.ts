import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phone-verification codes (Phase 8). Kept separate from OtpCode, which is
 * keyed by email for sign-in: a phone code always belongs to an already
 * signed-in user AND the specific number they're verifying, so a code sent
 * to one number can never verify a different one. Same storage rules as
 * OtpCode: bcrypt-hashed, attempt-limited, TTL-reaped once expired.
 */
export interface IPhoneOtpCode extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  phoneNumber: string; // normalized E.164
  codeHash: string;
  attempts: number;
  consumedAt?: Date;
  expiresAt: Date;
  createdAt: Date;
}

const phoneOtpCodeSchema = new Schema<IPhoneOtpCode>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    phoneNumber: { type: String, required: true },
    codeHash: { type: String, required: true },
    attempts: { type: Number, default: 0 },
    consumedAt: { type: Date },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

phoneOtpCodeSchema.index({ userId: 1, phoneNumber: 1, createdAt: -1 });
phoneOtpCodeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const PhoneOtpCode: Model<IPhoneOtpCode> =
  models.PhoneOtpCode || model<IPhoneOtpCode>("PhoneOtpCode", phoneOtpCodeSchema);
