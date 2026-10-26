import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase A-1: the admin console's step-up (server/admin/auth.service.ts).
 *
 * Entering the console needs a normal Beryl sign-in plus a fresh check
 * with a factor only this admin has: a passkey, or a 6-digit code from an
 * authenticator app (TOTP). Each admin sets up their first factor with the
 * one-time setup code that `npm run admin:grant` prints, so a stolen Beryl
 * session can't add its own factor.
 */

// ---------------------------------------------------------------------------
// A factor: a passkey or an authenticator app.

export interface IAdminCredential extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  kind: "passkey" | "totp";
  label: string;
  /** Passkey: base64url credential id, COSE public key, signature counter, transports. */
  credentialId?: string | null;
  publicKey?: string | null;
  counter?: number;
  transports?: string[];
  /** TOTP: the secret, encrypted (AES-256-GCM under ADMIN_SECRET_KEY), and the last time step used (a code works once). */
  totpSecret?: { iv: string; ct: string; tag: string } | null;
  lastStep?: number;
  lastUsedAt?: Date | null;
  createdAt: Date;
}

const adminCredentialSchema = new Schema<IAdminCredential>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    kind: { type: String, enum: ["passkey", "totp"], required: true },
    label: { type: String, required: true, maxlength: 60 },
    credentialId: { type: String, default: null, maxlength: 512 },
    publicKey: { type: String, default: null, maxlength: 2048 },
    counter: { type: Number, default: 0 },
    transports: [{ type: String, maxlength: 20 }],
    totpSecret: {
      type: new Schema({ iv: { type: String, required: true }, ct: { type: String, required: true }, tag: { type: String, required: true } }, { _id: false }),
      default: null,
    },
    lastStep: { type: Number, default: 0 },
    lastUsedAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
adminCredentialSchema.index({ userId: 1 });
adminCredentialSchema.index({ credentialId: 1 }, { unique: true, partialFilterExpression: { credentialId: { $type: "string" } } });

export const AdminCredential: Model<IAdminCredential> = models.AdminCredential || model<IAdminCredential>("AdminCredential", adminCredentialSchema);

// ---------------------------------------------------------------------------
// The one-time setup code from `npm run admin:grant` (only its hash is kept).

export interface IAdminSetupCode extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  codeHash: string;
  expiresAt: Date;
  usedAt?: Date | null;
  attempts: number;
}

const adminSetupCodeSchema = new Schema<IAdminSetupCode>({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
  codeHash: { type: String, required: true },
  expiresAt: { type: Date, required: true },
  usedAt: { type: Date, default: null },
  attempts: { type: Number, default: 0 },
});

export const AdminSetupCode: Model<IAdminSetupCode> = models.AdminSetupCode || model<IAdminSetupCode>("AdminSetupCode", adminSetupCodeSchema);

// ---------------------------------------------------------------------------
// A pending step: a passkey challenge, or an authenticator secret waiting for its first code.

export interface IAdminChallenge extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  /** The Beryl session it was made for: it can only be finished from there. */
  sessionId: Types.ObjectId;
  purpose: "stepup" | "enrol_passkey" | "enrol_totp";
  challenge?: string | null;
  totpSecret?: { iv: string; ct: string; tag: string } | null;
  /** Enrolment with the setup code: it was checked when this challenge was made. */
  setupCodeId?: Types.ObjectId | null;
  expiresAt: Date;
}

const adminChallengeSchema = new Schema<IAdminChallenge>({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  sessionId: { type: Schema.Types.ObjectId, required: true },
  purpose: { type: String, enum: ["stepup", "enrol_passkey", "enrol_totp"], required: true },
  challenge: { type: String, default: null },
  totpSecret: {
    type: new Schema({ iv: { type: String, required: true }, ct: { type: String, required: true }, tag: { type: String, required: true } }, { _id: false }),
    default: null,
  },
  setupCodeId: { type: Schema.Types.ObjectId, default: null },
  expiresAt: { type: Date, required: true },
});
adminChallengeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
adminChallengeSchema.index({ userId: 1, purpose: 1 });

export const AdminChallenge: Model<IAdminChallenge> = models.AdminChallenge || model<IAdminChallenge>("AdminChallenge", adminChallengeSchema);

// ---------------------------------------------------------------------------
// An admin session: a step-up on top of one Beryl session.

export interface IAdminSession extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  /** The Beryl session it sits on. Logging that out ends this too. */
  sessionId: Types.ObjectId;
  /** Only its hash is kept; the cookie holds the token. */
  tokenHash: string;
  factor: "passkey" | "totp";
  steppedUpAt: Date;
  lastActiveAt: Date;
  expiresAt: Date;
  endedAt?: Date | null;
  ip?: string | null;
  device?: string | null;
}

const adminSessionSchema = new Schema<IAdminSession>({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  sessionId: { type: Schema.Types.ObjectId, required: true },
  tokenHash: { type: String, required: true, unique: true },
  factor: { type: String, enum: ["passkey", "totp"], required: true },
  steppedUpAt: { type: Date, required: true },
  lastActiveAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
  endedAt: { type: Date, default: null },
  ip: { type: String, default: null, maxlength: 64 },
  device: { type: String, default: null, maxlength: 120 },
});
adminSessionSchema.index({ userId: 1, endedAt: 1 });

export const AdminSession: Model<IAdminSession> = models.AdminSession || model<IAdminSession>("AdminSession", adminSessionSchema);
