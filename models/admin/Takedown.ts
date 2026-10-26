import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase A-1: a legal or copyright (DMCA) takedown request, logged by an
 * admin when it arrives (by email or post) and then acted on: the content
 * removed, or the request rejected with a reason. Kept as a record.
 */
export interface ITakedown extends Document {
  _id: Types.ObjectId;
  ref: string;
  kind: "copyright" | "legal" | "other";
  requester: { name: string; email: string; organisation?: string | null };
  /** What the request points at: a link inside Beryl, and the content it resolves to. */
  contentUrl: string;
  targetType?: "video" | "community_post" | null;
  targetId?: Types.ObjectId | null;
  description: string;
  receivedAt: Date;
  status: "open" | "actioned" | "rejected";
  decision?: string | null;
  decidedBy?: Types.ObjectId | null;
  decidedAt?: Date | null;
  loggedBy: Types.ObjectId;
  createdAt: Date;
}

const takedownSchema = new Schema<ITakedown>(
  {
    ref: { type: String, required: true, unique: true },
    kind: { type: String, enum: ["copyright", "legal", "other"], required: true },
    requester: {
      type: new Schema(
        { name: { type: String, required: true, maxlength: 120 }, email: { type: String, required: true, maxlength: 200 }, organisation: { type: String, default: null, maxlength: 120 } },
        { _id: false }
      ),
      required: true,
    },
    contentUrl: { type: String, required: true, maxlength: 500 },
    targetType: { type: String, enum: ["video", "community_post", null], default: null },
    targetId: { type: Schema.Types.ObjectId, default: null },
    description: { type: String, required: true, maxlength: 4000 },
    receivedAt: { type: Date, required: true },
    status: { type: String, enum: ["open", "actioned", "rejected"], required: true },
    decision: { type: String, default: null, maxlength: 500 },
    decidedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    decidedAt: { type: Date, default: null },
    loggedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
takedownSchema.index({ status: 1, receivedAt: -1 });

export const Takedown: Model<ITakedown> = models.Takedown || model<ITakedown>("Takedown", takedownSchema);
