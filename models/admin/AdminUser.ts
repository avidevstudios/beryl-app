import { Schema, model, models, Types, type Document, type Model } from "mongoose";
import { ADMIN_ROLES, type AdminRole } from "@/lib/admin/config";

/**
 * Phase A-1: who may use the admin console, and as what. There is no
 * sign-up: rows are only made and removed by `npm run admin:grant` and
 * `npm run admin:revoke` (scripts/admin.ts), run by someone with access to
 * the server. A revoked admin keeps the row with `revokedAt` (the audit log
 * still names them), and their admin sessions end on the next request.
 */
export interface IAdminUser extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  role: AdminRole;
  grantedAt: Date;
  revokedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const adminUserSchema = new Schema<IAdminUser>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    role: { type: String, enum: ADMIN_ROLES, required: true },
    grantedAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

export const AdminUser: Model<IAdminUser> = models.AdminUser || model<IAdminUser>("AdminUser", adminUserSchema);
