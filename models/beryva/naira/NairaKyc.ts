import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/** Phase A-1: why an admin turned down a proof of address (each has a message for the person, lib/beryva/naira/kyc-review.ts). */
export const TIER3_REJECT_REASONS = ["unreadable", "name_mismatch", "address_mismatch", "too_old", "wrong_document"] as const;
export type Tier3RejectReason = (typeof TIER3_REJECT_REASONS)[number];

/**
 * Phase I-7: a person's identity checks for naira (KYC). Tier 1 isn't
 * stored here: it's the sign-in email (always verified by its code) and a
 * verified phone number on the account.
 *
 * Never stored: a full BVN or NIN, the date of birth, the selfie or the
 * address document. Only the provider's reference, the last 4 digits, the
 * verified legal name (for the naira account and bank name checks) and
 * when each check passed (NDPA: collect only what's needed).
 */
export interface INairaKyc extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  tier2?: {
    method: "bvn" | "nin";
    last4: string;
    provider: string;
    providerRef: string;
    legalName: { first: string; last: string; middle?: string | null };
    selfie: { provider: string; providerRef: string; checkedAt: Date };
    verifiedAt: Date;
  } | null;
  tier3?: {
    address: { line1: string; city: string; state: string };
    provider: string;
    providerRef: string;
    /** A SHA-256 of the document, checked in the browser; the document itself isn't uploaded. */
    documentHash: string;
    verifiedAt: Date;
    /** Phase A-1: the admin who approved it. */
    reviewedBy?: Types.ObjectId | null;
  } | null;
  /**
   * Phase A-1: a Tier 3 submission waiting for an admin (compliance) to
   * look at it, or the last one they rejected (with the reason the person
   * sees). Approving moves it to `tier3`.
   */
  tier3Review?: {
    address: { line1: string; city: string; state: string };
    provider: string;
    providerRef: string;
    documentHash: string;
    submittedAt: Date;
    status: "pending" | "rejected";
    rejectedReason?: Tier3RejectReason | null;
    decidedAt?: Date | null;
  } | null;
  /** Failed identity checks (each is also in the audit log). */
  failedChecks: number;
  createdAt: Date;
  updatedAt: Date;
}

const nairaKycSchema = new Schema<INairaKyc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    tier2: {
      type: new Schema(
        {
          method: { type: String, enum: ["bvn", "nin"], required: true },
          last4: { type: String, required: true, match: /^\d{4}$/ },
          provider: { type: String, required: true, maxlength: 40 },
          providerRef: { type: String, required: true, maxlength: 120 },
          legalName: {
            type: new Schema({ first: { type: String, required: true, maxlength: 60 }, last: { type: String, required: true, maxlength: 60 }, middle: { type: String, maxlength: 60, default: null } }, { _id: false }),
            required: true,
          },
          selfie: {
            type: new Schema({ provider: { type: String, required: true }, providerRef: { type: String, required: true, maxlength: 120 }, checkedAt: { type: Date, required: true } }, { _id: false }),
            required: true,
          },
          verifiedAt: { type: Date, required: true },
        },
        { _id: false }
      ),
      default: null,
    },
    tier3: {
      type: new Schema(
        {
          address: {
            type: new Schema({ line1: { type: String, required: true, maxlength: 120 }, city: { type: String, required: true, maxlength: 60 }, state: { type: String, required: true, maxlength: 40 } }, { _id: false }),
            required: true,
          },
          provider: { type: String, required: true, maxlength: 40 },
          providerRef: { type: String, required: true, maxlength: 120 },
          documentHash: { type: String, required: true, match: /^[0-9a-f]{64}$/ },
          verifiedAt: { type: Date, required: true },
          reviewedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
        },
        { _id: false }
      ),
      default: null,
    },
    tier3Review: {
      type: new Schema(
        {
          address: {
            type: new Schema({ line1: { type: String, required: true, maxlength: 120 }, city: { type: String, required: true, maxlength: 60 }, state: { type: String, required: true, maxlength: 40 } }, { _id: false }),
            required: true,
          },
          provider: { type: String, required: true, maxlength: 40 },
          providerRef: { type: String, required: true, maxlength: 120 },
          documentHash: { type: String, required: true, match: /^[0-9a-f]{64}$/ },
          submittedAt: { type: Date, required: true },
          status: { type: String, enum: ["pending", "rejected"], required: true },
          rejectedReason: { type: String, enum: [...TIER3_REJECT_REASONS, null], default: null },
          decidedAt: { type: Date, default: null },
        },
        { _id: false }
      ),
      default: null,
    },
    failedChecks: { type: Number, default: 0 },
  },
  { timestamps: true }
);

nairaKycSchema.index({ "tier3Review.status": 1, "tier3Review.submittedAt": 1 });

export const NairaKyc: Model<INairaKyc> = models.NairaKyc || model<INairaKyc>("NairaKyc", nairaKycSchema);
