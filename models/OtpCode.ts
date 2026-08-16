import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * OTP codes are hashed (bcrypt) before storage, same as passwords — a
 * database read (or backup leak) should never hand out a usable code.
 * One document per requested code; the TTL index removes it once expired
 * regardless of whether it was consumed, so failed/abandoned attempts
 * don't linger.
 */
export interface IOtpCode extends Document {
  _id: Types.ObjectId;
  email: string;
  codeHash: string;
  purpose: "sign_in" | "verify_email";
  attempts: number;
  consumedAt?: Date;
  expiresAt: Date;
  createdAt: Date;
}

const otpCodeSchema = new Schema<IOtpCode>(
  {
    email: { type: String, required: true, lowercase: true, trim: true },
    codeHash: { type: String, required: true },
    purpose: { type: String, enum: ["sign_in", "verify_email"], required: true },
    attempts: { type: Number, default: 0 },
    consumedAt: { type: Date },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

otpCodeSchema.index({ email: 1, createdAt: -1 });
otpCodeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const OtpCode: Model<IOtpCode> = models.OtpCode || model<IOtpCode>("OtpCode", otpCodeSchema);
