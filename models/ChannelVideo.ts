import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase 13b — channel video posts. These models existed before (unused,
 * with fields for hashtags, mentions, visibility and nested comments that
 * were never built); they now hold exactly what the channel feature uses.
 * Counters are only changed together with the row that justifies them (a
 * like/view row inserted, a comment created/deleted), so repeating a
 * request can't inflate them.
 */

/** A verified Cloudinary video — never a client-supplied URL. */
export interface IChannelVideoMedia {
  url: string;
  publicId: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
  sizeBytes?: number;
}

export interface IChannelVideo extends Document {
  _id: Types.ObjectId;
  authorId: Types.ObjectId;
  media: IChannelVideoMedia;
  caption?: string;
  likeCount: number;
  commentCount: number;
  viewCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const channelVideoMediaSchema = new Schema<IChannelVideoMedia>(
  {
    url: { type: String, required: true },
    publicId: { type: String, required: true },
    width: Number,
    height: Number,
    durationSeconds: Number,
    sizeBytes: Number,
  },
  { _id: false }
);

const channelVideoSchema = new Schema<IChannelVideo>(
  {
    authorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    media: { type: channelVideoMediaSchema, required: true },
    caption: { type: String, maxlength: 500 },
    likeCount: { type: Number, default: 0 },
    commentCount: { type: Number, default: 0 },
    viewCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

channelVideoSchema.index({ authorId: 1, createdAt: -1, _id: -1 });
channelVideoSchema.index({ createdAt: -1, _id: -1 });

export const ChannelVideo: Model<IChannelVideo> =
  models.ChannelVideo || model<IChannelVideo>("ChannelVideo", channelVideoSchema);

export interface IVideoLike extends Document {
  _id: Types.ObjectId;
  videoId: Types.ObjectId;
  userId: Types.ObjectId;
  createdAt: Date;
}
const videoLikeSchema = new Schema<IVideoLike>(
  {
    videoId: { type: Schema.Types.ObjectId, ref: "ChannelVideo", required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
// One like per user per video.
videoLikeSchema.index({ videoId: 1, userId: 1 }, { unique: true });

export const VideoLike: Model<IVideoLike> = models.VideoLike || model<IVideoLike>("VideoLike", videoLikeSchema);

/** Flat comments (no replies). */
export interface IVideoComment extends Document {
  _id: Types.ObjectId;
  videoId: Types.ObjectId;
  authorId: Types.ObjectId;
  text: string;
  createdAt: Date;
}
const videoCommentSchema = new Schema<IVideoComment>(
  {
    videoId: { type: Schema.Types.ObjectId, ref: "ChannelVideo", required: true },
    authorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    text: { type: String, required: true, maxlength: 500 },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
videoCommentSchema.index({ videoId: 1, createdAt: -1, _id: -1 });

export const VideoComment: Model<IVideoComment> =
  models.VideoComment || model<IVideoComment>("VideoComment", videoCommentSchema);

export interface IVideoView extends Document {
  _id: Types.ObjectId;
  videoId: Types.ObjectId;
  viewerId: Types.ObjectId;
  createdAt: Date;
}
const videoViewSchema = new Schema<IVideoView>(
  {
    videoId: { type: Schema.Types.ObjectId, ref: "ChannelVideo", required: true },
    viewerId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
// One view per viewer per video.
videoViewSchema.index({ videoId: 1, viewerId: 1 }, { unique: true });

export const VideoView: Model<IVideoView> = models.VideoView || model<IVideoView>("VideoView", videoViewSchema);
