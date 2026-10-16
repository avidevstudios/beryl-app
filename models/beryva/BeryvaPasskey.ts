import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase I-4: a passkey for the Beryva lock (docs/beryva-key-design.md 4.1
 * and 4.2). The server keeps what it needs to check a sign-in (credential
 * id, public key, counter) and, when the passkey supports PRF, the passkey
 * slot: the phrase's entropy encrypted with a key only the passkey's PRF
 * output can make. The server never sees that output, so it can't open
 * the slot. `slot` is null for a passkey without PRF.
 */
export interface IBeryvaPasskey extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  /** base64url. */
  credentialId: string;
  /** COSE public key, base64url. */
  publicKey: string;
  counter: number;
  transports: string[];
  /** The PRF salt for this passkey, base64url (32 random bytes). */
  prfSalt: string;
  slot: { v: 1; iv: string; ct: string } | null;
  /** Which wallet the slot belongs to (its lock-proof key), part of the slot's additional data. */
  lockProofPublicKey: string;
  label: string;
  lastUsedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const beryvaPasskeySchema = new Schema<IBeryvaPasskey>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    credentialId: { type: String, required: true, unique: true },
    publicKey: { type: String, required: true },
    counter: { type: Number, required: true, default: 0 },
    transports: { type: [String], default: [] },
    prfSalt: { type: String, required: true },
    slot: { type: new Schema({ v: Number, iv: String, ct: String }, { _id: false }), default: null },
    lockProofPublicKey: { type: String, required: true },
    label: { type: String, required: true, maxlength: 120 },
    lastUsedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

export const BeryvaPasskey: Model<IBeryvaPasskey> = models.BeryvaPasskey || model<IBeryvaPasskey>("BeryvaPasskey", beryvaPasskeySchema);
