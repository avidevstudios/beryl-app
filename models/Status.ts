import { Schema, model, models, Types, type Document, type Model } from "mongoose";
import { songChoiceSchema, type ISongChoice } from "@/models/Song";

/**
 * Phase 13a — who can see a status, chosen per status:
 * - "friends": mutual followers (the default);
 * - "followers": anyone who follows the author (friends included);
 * - "custom": selected friends — on the list AND still a friend.
 * Checked at read time (canViewStatus / resolveCanViewStatus), never across a block.
 */
export type StatusAudience = "friends" | "followers" | "custom";

/** Phase 13a — a verified Cloudinary asset (photo/video status); never a client-supplied URL. */
export interface IStatusMedia {
  url: string;
  publicId: string;
  resourceType: "image" | "video";
  width?: number;
  height?: number;
  durationSeconds?: number;
  sizeBytes?: number;
}

export interface IStatus extends Document {
  _id: Types.ObjectId;
  authorId: Types.ObjectId;
  type: "text" | "image" | "video";
  /** The text of a text status, or the caption of a photo/video status. */
  text?: string;
  media?: IStatusMedia;
  backgroundColor?: string; // text statuses only
  privacy: StatusAudience;
  customAudienceIds?: Types.ObjectId[];
  viewCount: number;
  /** Phase C-3: photo and video statuses can have a song, mixed in at playback. */
  song?: ISongChoice;
  /** 24 h after posting. Every read filters on this — the TTL index below only cleans up later. */
  expiresAt: Date;
  createdAt: Date;
}

const statusMediaSchema = new Schema<IStatusMedia>(
  {
    url: { type: String, required: true },
    publicId: { type: String, required: true },
    resourceType: { type: String, enum: ["image", "video"], required: true },
    width: Number,
    height: Number,
    durationSeconds: Number,
    sizeBytes: Number,
  },
  { _id: false }
);

const statusSchema = new Schema<IStatus>(
  {
    authorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    type: { type: String, enum: ["text", "image", "video"], required: true },
    text: { type: String, maxlength: 700 },
    media: { type: statusMediaSchema },
    backgroundColor: { type: String },
    privacy: { type: String, enum: ["friends", "followers", "custom"], default: "friends" },
    customAudienceIds: [{ type: Schema.Types.ObjectId, ref: "User" }],
    viewCount: { type: Number, default: 0 },
    song: { type: songChoiceSchema },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

statusSchema.index({ authorId: 1, expiresAt: 1 });
// TTL index: MongoDB deletes expired statuses some time after expiresAt (the
// reaper runs about once a minute and can lag). Reads never rely on it —
// they always filter expiresAt > now.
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
statusViewSchema.index({ viewerId: 1, statusId: 1 });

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
