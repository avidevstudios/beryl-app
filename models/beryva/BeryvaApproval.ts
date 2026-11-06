import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase I-5: a Beryva lock check made for one exact transaction
 * (docs/beryva-key-design.md 4.4 and 6.3). The PIN's lock proof, or the
 * passkey's challenge, covers `intentHash`, the hash of the unsigned
 * transaction. The server relays a signed transaction only if its hash
 * matches an unused approval of this session from the last few minutes,
 * and uses it up in the same atomic update.
 */
export interface IBeryvaApproval extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  sessionId: Types.ObjectId;
  sendId: Types.ObjectId;
  intentHash: string;
  /** Phase DEMO: "demo" when the server signed for a demo pool wallet (server/demo/signer.service.ts). */
  method: "pin" | "passkey" | "gate" | "demo";
  deviceId?: string | null;
  expiresAt: Date;
  usedAt?: Date | null;
  createdAt: Date;
}

const beryvaApprovalSchema = new Schema<IBeryvaApproval>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    sessionId: { type: Schema.Types.ObjectId, ref: "Session", required: true },
    sendId: { type: Schema.Types.ObjectId, ref: "BeryvaSend", required: true },
    intentHash: { type: String, required: true, maxlength: 128 },
    method: { type: String, enum: ["pin", "passkey", "gate", "demo"], required: true },
    deviceId: { type: String, default: null },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

beryvaApprovalSchema.index({ sendId: 1, sessionId: 1, intentHash: 1, usedAt: 1 });
beryvaApprovalSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 24 * 60 * 60 });

export const BeryvaApproval: Model<IBeryvaApproval> = models.BeryvaApproval || model<IBeryvaApproval>("BeryvaApproval", beryvaApprovalSchema);
