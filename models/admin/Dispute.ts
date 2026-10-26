import { Schema, model, models, Types, type Document, type Model } from "mongoose";
import { DISPUTE_STATES, type DisputeState } from "@/lib/admin/config";

/**
 * Phase A-1: the disputes framework for I-8 (P2P). A case has a state, the
 * two sides, evidence, internal notes and a timeline of everything that
 * happened. No P2P logic yet: I-8 links a case to an order and its escrow,
 * and resolving a case will then release or return the escrow.
 */
export type TimelineKind = "opened" | "state" | "note" | "evidence" | "assigned";

export interface ITimelineEntry {
  at: Date;
  by: Types.ObjectId;
  kind: TimelineKind;
  /** For "state": the new state. */
  state?: DisputeState | null;
  /** The note, or the reason for a state change. Internal: never shown to buyer or seller. */
  text?: string | null;
  evidenceId?: Types.ObjectId | null;
}

export interface IDispute extends Document {
  _id: Types.ObjectId;
  /** Short reference for people (D-XXXXXX). */
  ref: string;
  subject: string;
  state: DisputeState;
  buyerId: Types.ObjectId;
  sellerId: Types.ObjectId;
  /** What's in dispute, as written by the admin until I-8 links an order. */
  amount?: string | null;
  asset?: string | null;
  /** I-8: the P2P order this case is about. */
  orderRef?: string | null;
  assignedTo?: Types.ObjectId | null;
  timeline: ITimelineEntry[];
  openedBy: Types.ObjectId;
  closedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const timelineSchema = new Schema<ITimelineEntry>(
  {
    at: { type: Date, required: true },
    by: { type: Schema.Types.ObjectId, ref: "User", required: true },
    kind: { type: String, enum: ["opened", "state", "note", "evidence", "assigned"], required: true },
    state: { type: String, enum: [...DISPUTE_STATES, null], default: null },
    text: { type: String, default: null, maxlength: 2000 },
    evidenceId: { type: Schema.Types.ObjectId, default: null },
  },
  { _id: false }
);

const disputeSchema = new Schema<IDispute>(
  {
    ref: { type: String, required: true, unique: true },
    subject: { type: String, required: true, maxlength: 140 },
    state: { type: String, enum: DISPUTE_STATES, required: true },
    buyerId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    sellerId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    amount: { type: String, default: null, maxlength: 40 },
    asset: { type: String, default: null, maxlength: 10 },
    orderRef: { type: String, default: null, maxlength: 80 },
    assignedTo: { type: Schema.Types.ObjectId, ref: "User", default: null },
    timeline: { type: [timelineSchema], default: [] },
    openedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    closedAt: { type: Date, default: null },
  },
  { timestamps: true }
);
disputeSchema.index({ state: 1, updatedAt: -1 });
disputeSchema.index({ buyerId: 1 });
disputeSchema.index({ sellerId: 1 });

export const Dispute: Model<IDispute> = models.Dispute || model<IDispute>("Dispute", disputeSchema);

/**
 * Evidence on a case. The file itself is kept here (at most 2 MB, images
 * and PDFs) and only served to admins, never through a public CDN link:
 * evidence often holds bank details and other personal data.
 */
export interface IDisputeEvidence extends Document {
  _id: Types.ObjectId;
  disputeId: Types.ObjectId;
  fileName: string;
  contentType: string;
  size: number;
  sha256: string;
  data: Buffer;
  uploadedBy: Types.ObjectId;
  /** Who it came from. */
  source: "buyer" | "seller" | "beryl";
  createdAt: Date;
}

const disputeEvidenceSchema = new Schema<IDisputeEvidence>(
  {
    disputeId: { type: Schema.Types.ObjectId, ref: "Dispute", required: true },
    fileName: { type: String, required: true, maxlength: 120 },
    contentType: { type: String, required: true, maxlength: 60 },
    size: { type: Number, required: true },
    sha256: { type: String, required: true, match: /^[0-9a-f]{64}$/ },
    data: { type: Buffer, required: true, select: false },
    uploadedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    source: { type: String, enum: ["buyer", "seller", "beryl"], required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
disputeEvidenceSchema.index({ disputeId: 1, createdAt: 1 });

export const DisputeEvidence: Model<IDisputeEvidence> = models.DisputeEvidence || model<IDisputeEvidence>("DisputeEvidence", disputeEvidenceSchema);
