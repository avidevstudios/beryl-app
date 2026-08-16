import { Schema, model, models, Types, type Document, type Model } from "mongoose";

export interface IChannelVideo extends Document {
  _id: Types.ObjectId;
  authorId: Types.ObjectId;
  videoUrl: string;
  thumbnailUrl?: string;
  durationSeconds?: number;
  caption?: string;
  hashtags: string[];
  mentionedUserIds: Types.ObjectId[];
  visibility: "public" | "followers" | "private";
  likeCount: number;
  commentCount: number;
  shareCount: number;
  viewCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const channelVideoSchema = new Schema<IChannelVideo>(
  {
    authorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    videoUrl: { type: String, required: true },
    thumbnailUrl: { type: String },
    durationSeconds: { type: Number },
    caption: { type: String, maxlength: 500 },
    hashtags: { type: [String], default: [], index: true },
    mentionedUserIds: [{ type: Schema.Types.ObjectId, ref: "User" }],
    visibility: { type: String, enum: ["public", "followers", "private"], default: "public" },
    likeCount: { type: Number, default: 0 },
    commentCount: { type: Number, default: 0 },
    shareCount: { type: Number, default: 0 },
    viewCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

channelVideoSchema.index({ authorId: 1, createdAt: -1 });
channelVideoSchema.index({ visibility: 1, createdAt: -1 });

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
videoLikeSchema.index({ videoId: 1, userId: 1 }, { unique: true });

export const VideoLike: Model<IVideoLike> =
  models.VideoLike || model<IVideoLike>("VideoLike", videoLikeSchema);

export interface IVideoComment extends Document {
  _id: Types.ObjectId;
  videoId: Types.ObjectId;
  authorId: Types.ObjectId;
  parentCommentId?: Types.ObjectId;
  text: string;
  likeCount: number;
  createdAt: Date;
}
const videoCommentSchema = new Schema<IVideoComment>(
  {
    videoId: { type: Schema.Types.ObjectId, ref: "ChannelVideo", required: true },
    authorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    parentCommentId: { type: Schema.Types.ObjectId, ref: "VideoComment" },
    text: { type: String, required: true, maxlength: 500 },
    likeCount: { type: Number, default: 0 },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
videoCommentSchema.index({ videoId: 1, createdAt: -1 });

export const VideoComment: Model<IVideoComment> =
  models.VideoComment || model<IVideoComment>("VideoComment", videoCommentSchema);

export interface IVideoView extends Document {
  _id: Types.ObjectId;
  videoId: Types.ObjectId;
  viewerId?: Types.ObjectId; // optional: anonymous views allowed
  watchedSeconds: number;
  createdAt: Date;
}
const videoViewSchema = new Schema<IVideoView>(
  {
    videoId: { type: Schema.Types.ObjectId, ref: "ChannelVideo", required: true },
    viewerId: { type: Schema.Types.ObjectId, ref: "User" },
    watchedSeconds: { type: Number, default: 0 },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
videoViewSchema.index({ videoId: 1, createdAt: -1 });

export const VideoView: Model<IVideoView> =
  models.VideoView || model<IVideoView>("VideoView", videoViewSchema);
