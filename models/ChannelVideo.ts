import { postIpfsSchema, type IPostIpfs } from "@/models/PostIpfs";
import { Schema, model, models, Types, type Document, type Model } from "mongoose";
import { songChoiceSchema, type ISongChoice } from "@/models/Song";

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

/** Phase C-1: one photo of a photo post, also verified on Cloudinary. */
export interface IChannelPostPhoto {
  url: string;
  publicId: string;
  width?: number;
  height?: number;
}

/** Phase C-1: a post is a video or a set of 1 to 10 photos. The model keeps its old name. */
export type ChannelPostKind = "video" | "photos";

export interface IChannelVideo extends Document {
  _id: Types.ObjectId;
  authorId: Types.ObjectId;
  kind: ChannelPostKind;
  /** Video posts only. */
  media?: IChannelVideoMedia;
  /** Photo posts only, in order. */
  photos?: IChannelPostPhoto[];
  caption?: string;
  likeCount: number;
  commentCount: number;
  viewCount: number;
  /** Phase C-1: once per person (VideoShare rows). */
  shareCount: number;
  /** Phase C-3: a song from the library, mixed in at playback (the video file is never changed). */
  song?: ISongChoice;
  /** Phase W-2: the post's copy on IPFS. */
  ipfs?: IPostIpfs | null;
  /** Phase W-2: set when the creator made it a paid post (its media then lives encrypted on IPFS). */
  paidPostId?: Types.ObjectId | null;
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

const channelPostPhotoSchema = new Schema<IChannelPostPhoto>(
  {
    url: { type: String, required: true },
    publicId: { type: String, required: true },
    width: Number,
    height: Number,
  },
  { _id: false }
);

const channelVideoSchema = new Schema<IChannelVideo>(
  {
    authorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    kind: { type: String, enum: ["video", "photos"], default: "video" },
    // Required for video posts, absent on photo posts (checked by the service before create).
    media: { type: channelVideoMediaSchema },
    photos: { type: [channelPostPhotoSchema], default: undefined },
    caption: { type: String, maxlength: 500 },
    likeCount: { type: Number, default: 0 },
    commentCount: { type: Number, default: 0 },
    viewCount: { type: Number, default: 0 },
    shareCount: { type: Number, default: 0 },
    song: { type: songChoiceSchema },
    ipfs: { type: postIpfsSchema, default: null },
    paidPostId: { type: Schema.Types.ObjectId, ref: "PaidPost", default: null },
  },
  { timestamps: true }
);

channelVideoSchema.index({ authorId: 1, createdAt: -1, _id: -1 });
channelVideoSchema.index({ createdAt: -1, _id: -1 });
// Phase C-3: a song's page lists the posts using it.
channelVideoSchema.index({ "song.songId": 1, createdAt: -1, _id: -1 }, { partialFilterExpression: { "song.songId": { $exists: true } } });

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

/** Phase C-1: one share per person per post, so the share count can't be inflated by repeating. */
export interface IVideoShare extends Document {
  _id: Types.ObjectId;
  videoId: Types.ObjectId;
  userId: Types.ObjectId;
  createdAt: Date;
}
const videoShareSchema = new Schema<IVideoShare>(
  {
    videoId: { type: Schema.Types.ObjectId, ref: "ChannelVideo", required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
videoShareSchema.index({ videoId: 1, userId: 1 }, { unique: true });

export const VideoShare: Model<IVideoShare> = models.VideoShare || model<IVideoShare>("VideoShare", videoShareSchema);

/** Phase C-1: "Not interested" (and a reported post): left out of this person's Explore. */
export interface IVideoHide extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  videoId: Types.ObjectId;
  createdAt: Date;
}
const videoHideSchema = new Schema<IVideoHide>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    videoId: { type: Schema.Types.ObjectId, ref: "ChannelVideo", required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
videoHideSchema.index({ userId: 1, videoId: 1 }, { unique: true });
videoHideSchema.index({ videoId: 1 });

export const VideoHide: Model<IVideoHide> = models.VideoHide || model<IVideoHide>("VideoHide", videoHideSchema);
