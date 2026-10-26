import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase A-1: admins' internal notes about a person. Never shown to the
 * person. Kept (not edited) so the history of a case stays readable.
 */
export interface IAdminNote extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  authorId: Types.ObjectId;
  text: string;
  createdAt: Date;
}

const adminNoteSchema = new Schema<IAdminNote>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    authorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    text: { type: String, required: true, maxlength: 2000 },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
adminNoteSchema.index({ userId: 1, createdAt: -1 });

export const AdminNote: Model<IAdminNote> = models.AdminNote || model<IAdminNote>("AdminNote", adminNoteSchema);
