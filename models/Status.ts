import { Schema, model, models, Types, type Document, type Model } from "mongoose";

export interface IStatus extends Document {
  _id: Types.ObjectId;
  authorId: Types.ObjectId;
  type: "text" | "image" | "video";
  text?: string;
  mediaUrl?: string;
  backgroundColor?: string; // for text statuses
  privacy: "everyone" | "contacts" | "friends" | "custom";
  customAudienceIds?: Types.ObjectId[];
  viewCount: number;
  reactionCount: number;
  replyCount: number;
  expiresAt: Date;
  createdAt: Date;
}

const statusSchema = new Schema<IStatus>(
  {
    authorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    type: { type: String, enum: ["text", "image", "video"], required: true },
    text: { type: String, maxlength: 700 },
    mediaUrl: { type: String },
    backgroundColor: { type: String },
    privacy: { type: String, enum: ["everyone", "contacts", "friends", "custom"], default: "friends" },
    customAudienceIds: [{ type: Schema.Types.ObjectId, ref: "User" }],
    viewCount: { type: Number, default: 0 },
    reactionCount: { type: Number, default: 0 },
    replyCount: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

statusSchema.index({ authorId: 1, createdAt: -1 });
// TTL index: MongoDB automatically deletes expired statuses (24h lifespan).
statusSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Status: Model<IStatus> = models.Status || model<IStatus>("Status", statusSchema);

export interface IStatusView extends Document {
  _id: Types.ObjectId;
  statusId: Types.ObjectId;
  viewerId: Types.ObjectId;
  viewedAt: Date;
}
const statusViewSchema = new Schema<IStatusView>({
  statusId: { type: Schema.Types.ObjectId, ref: "Status", required: true },
  viewerId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  viewedAt: { type: Date, default: Date.now },
});
statusViewSchema.index({ statusId: 1, viewerId: 1 }, { unique: true });

export const StatusView: Model<IStatusView> =
  models.StatusView || model<IStatusView>("StatusView", statusViewSchema);

export interface IStatusReaction extends Document {
  _id: Types.ObjectId;
  statusId: Types.ObjectId;
  userId: Types.ObjectId;
  emoji: string;
  createdAt: Date;
}
const statusReactionSchema = new Schema<IStatusReaction>(
  {
    statusId: { type: Schema.Types.ObjectId, ref: "Status", required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    emoji: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
statusReactionSchema.index({ statusId: 1, userId: 1 }, { unique: true });

export const StatusReaction: Model<IStatusReaction> =
  models.StatusReaction || model<IStatusReaction>("StatusReaction", statusReactionSchema);

export interface IStatusReply extends Document {
  _id: Types.ObjectId;
  statusId: Types.ObjectId;
  authorId: Types.ObjectId;
  text: string;
  createdAt: Date;
}
const statusReplySchema = new Schema<IStatusReply>(
  {
    statusId: { type: Schema.Types.ObjectId, ref: "Status", required: true },
    authorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    text: { type: String, required: true, maxlength: 1000 },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
statusReplySchema.index({ statusId: 1, createdAt: -1 });

export const StatusReply: Model<IStatusReply> =
  models.StatusReply || model<IStatusReply>("StatusReply", statusReplySchema);
