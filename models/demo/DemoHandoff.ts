import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase DEMO: carries a demo account from one app to the other (Beryl and
 * BitKorra sign their sessions with different secrets, but share the
 * database). A random code, only its SHA-256 stored, good for 60 seconds
 * and used once. Only ever made for demo accounts, and only redeemed for
 * one (server/demo/handoff.service.ts), so it can never sign anyone into a
 * real account.
 */
export interface IDemoHandoff extends Document {
  _id: Types.ObjectId;
  codeHash: string;
  userId: Types.ObjectId;
  expiresAt: Date;
  usedAt?: Date | null;
  createdAt: Date;
}

const demoHandoffSchema = new Schema<IDemoHandoff>(
  {
    codeHash: { type: String, required: true, unique: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

demoHandoffSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 60 * 60 });

export const DemoHandoff: Model<IDemoHandoff> = models.DemoHandoff || model<IDemoHandoff>("DemoHandoff", demoHandoffSchema);
