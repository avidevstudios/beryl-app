import { Schema, model, models, Types, type Document, type Model } from "mongoose";
import { ADMIN_ROLES, type AdminRole } from "@/lib/admin/config";

/**
 * Phase A-1: every admin action, append-only: who (the admin and their role
 * at the time), what, the target, the written reason, when, and from which
 * IP and device. Rows are never edited or deleted (the hooks below refuse
 * it). Refused attempts are logged too (`outcome: "denied"`), so a role
 * probing for what it can't do shows up.
 *
 * Never holds secrets, full BVN or NIN numbers, recovery phrases or keys:
 * `detail` is a short summary written by the service.
 */
export interface IAdminAuditLog extends Document {
  _id: Types.ObjectId;
  /** Null for the command line (`npm run admin:grant`) and the server itself. */
  adminUserId?: Types.ObjectId | null;
  role?: AdminRole | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  reason?: string | null;
  detail?: string | null;
  outcome: "ok" | "denied" | "failed" | "requested";
  /** The four-eyes request this belongs to. */
  approvalId?: Types.ObjectId | null;
  ip?: string | null;
  device?: string | null;
  at: Date;
}

const adminAuditLogSchema = new Schema<IAdminAuditLog>({
  adminUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
  role: { type: String, enum: [...ADMIN_ROLES, null], default: null },
  action: { type: String, required: true, maxlength: 60 },
  targetType: { type: String, default: null, maxlength: 40 },
  targetId: { type: String, default: null, maxlength: 80 },
  reason: { type: String, default: null, maxlength: 500 },
  detail: { type: String, default: null, maxlength: 300 },
  outcome: { type: String, enum: ["ok", "denied", "failed", "requested"], required: true },
  approvalId: { type: Schema.Types.ObjectId, default: null },
  ip: { type: String, default: null, maxlength: 64 },
  device: { type: String, default: null, maxlength: 120 },
  at: { type: Date, required: true },
});
adminAuditLogSchema.index({ at: -1 });
adminAuditLogSchema.index({ adminUserId: 1, at: -1 });
adminAuditLogSchema.index({ action: 1, at: -1 });
adminAuditLogSchema.index({ targetType: 1, targetId: 1, at: -1 });

const refuse = function () {
  throw new Error("The admin audit log is append-only.");
};
for (const op of ["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace", "deleteOne", "deleteMany", "findOneAndDelete"] as const) {
  adminAuditLogSchema.pre(op, refuse);
}
adminAuditLogSchema.pre("save", function (next) {
  if (!this.isNew) return next(new Error("The admin audit log is append-only."));
  next();
});

export const AdminAuditLog: Model<IAdminAuditLog> = models.AdminAuditLog || model<IAdminAuditLog>("AdminAuditLog", adminAuditLogSchema);
