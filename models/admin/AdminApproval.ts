import { Schema, model, models, Types, type Document, type Model } from "mongoose";
import { FOUR_EYES_KINDS, type FourEyesKind } from "@/lib/admin/config";

/**
 * Phase A-1: a four-eyes request. A high-risk action (a ledger adjustment,
 * unfreezing money, raising a person's limits, turning a kill switch back
 * on) is stored here with its reason and takes effect only when a second
 * admin approves it. The one who asked can never approve it.
 *
 * `payload` is exactly what will run; it can't change after the request.
 */
export type ApprovalStatus = "pending" | "approved" | "rejected" | "cancelled" | "expired" | "failed";

export interface IAdminApproval extends Document {
  _id: Types.ObjectId;
  kind: FourEyesKind;
  /** The person or switch it acts on. */
  targetType: "user" | "switch" | "dispute";
  targetId: string;
  payload: Record<string, unknown>;
  /** One line for lists, written when the request is made. */
  summary: string;
  reason: string;
  requestedBy: Types.ObjectId;
  requestedAt: Date;
  expiresAt: Date;
  status: ApprovalStatus;
  decidedBy?: Types.ObjectId | null;
  decidedAt?: Date | null;
  decisionReason?: string | null;
  /** What happened when it ran (a journal id, or why it failed). */
  result?: string | null;
}

const adminApprovalSchema = new Schema<IAdminApproval>({
  kind: { type: String, enum: FOUR_EYES_KINDS, required: true },
  targetType: { type: String, enum: ["user", "switch", "dispute"], required: true },
  targetId: { type: String, required: true, maxlength: 80 },
  payload: { type: Schema.Types.Mixed, required: true },
  summary: { type: String, required: true, maxlength: 200 },
  reason: { type: String, required: true, maxlength: 500 },
  requestedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  requestedAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
  status: { type: String, enum: ["pending", "approved", "rejected", "cancelled", "expired", "failed"], required: true },
  decidedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  decidedAt: { type: Date, default: null },
  decisionReason: { type: String, default: null, maxlength: 500 },
  result: { type: String, default: null, maxlength: 300 },
});
adminApprovalSchema.index({ status: 1, requestedAt: -1 });
adminApprovalSchema.index({ targetType: 1, targetId: 1, status: 1 });

export const AdminApproval: Model<IAdminApproval> = models.AdminApproval || model<IAdminApproval>("AdminApproval", adminApprovalSchema);
