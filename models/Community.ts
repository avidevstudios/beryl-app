import { postIpfsSchema, type IPostIpfs } from "@/models/PostIpfs";
import {
  Schema,
  model,
  models,
  Types,
  type Document,
  type Model,
} from "mongoose";

/**
 * Phase C-2: Communities in the Channels tab, built like X Communities.
 * A community, its memberships (role and status), and its posts. Replies
 * and reposts are posts too, so one collection holds every feed entry and
 * one cursor pages through it. Counters move only together with the row
 * behind them (like / repost / membership inserted or removed).
 */

export interface ICommunityImage {
  url: string;
  publicId: string;
}

export interface ICommunityRule {
  title: string;
  details?: string;
}

export interface ICommunity extends Document {
  _id: Types.ObjectId;
  name: string;
  /** Lowercased name, for search. */
  nameLower: string;
  slug: string;
  description?: string;
  topic: string;
  banner?: ICommunityImage;
  avatar?: ICommunityImage;
  rules: ICommunityRule[];
  joinType: "open" | "request";
  ownerId: Types.ObjectId;
  memberCount: number;
  postCount: number;
  pinnedPostId?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const imageSchema = new Schema<ICommunityImage>(
  {
    url: { type: String, required: true },
    publicId: { type: String, required: true },
  },
  { _id: false },
);
const ruleSchema = new Schema<ICommunityRule>(
  {
    title: { type: String, required: true, maxlength: 60 },
    details: { type: String, maxlength: 200 },
  },
  { _id: false },
);

const communitySchema = new Schema<ICommunity>(
  {
    name: { type: String, required: true, maxlength: 50 },
    nameLower: { type: String, required: true },
    slug: { type: String, required: true, unique: true },
    description: { type: String, maxlength: 500 },
    topic: { type: String, required: true },
    banner: { type: imageSchema },
    avatar: { type: imageSchema },
    rules: { type: [ruleSchema], default: [] },
    joinType: { type: String, enum: ["open", "request"], default: "open" },
    ownerId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    memberCount: { type: Number, default: 0 },
    postCount: { type: Number, default: 0 },
    pinnedPostId: { type: Schema.Types.ObjectId, ref: "CommunityPost" },
  },
  { timestamps: true },
);
communitySchema.index({ topic: 1, memberCount: -1 });
communitySchema.index({ memberCount: -1, _id: -1 });

export const Community: Model<ICommunity> =
  models.Community || model<ICommunity>("Community", communitySchema);

export interface ICommunityMember extends Document {
  _id: Types.ObjectId;
  communityId: Types.ObjectId;
  userId: Types.ObjectId;
  role: "owner" | "moderator" | "member";
  /** pending = a join request; banned = removed and can't come back. */
  status: "active" | "pending" | "banned";
  rulesAcceptedAt?: Date;
  /** A member muted the community: it leaves their home feed. */
  mutedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const communityMemberSchema = new Schema<ICommunityMember>(
  {
    communityId: {
      type: Schema.Types.ObjectId,
      ref: "Community",
      required: true,
    },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    role: {
      type: String,
      enum: ["owner", "moderator", "member"],
      default: "member",
    },
    status: {
      type: String,
      enum: ["active", "pending", "banned"],
      default: "active",
    },
    rulesAcceptedAt: Date,
    mutedAt: Date,
  },
  { timestamps: true },
);
communityMemberSchema.index({ communityId: 1, userId: 1 }, { unique: true });
communityMemberSchema.index({ userId: 1, status: 1 });
communityMemberSchema.index({
  communityId: 1,
  status: 1,
  createdAt: -1,
  _id: -1,
});

export const CommunityMember: Model<ICommunityMember> =
  models.CommunityMember ||
  model<ICommunityMember>("CommunityMember", communityMemberSchema);

export interface ICommunityPostMedia {
  url: string;
  publicId: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
}

export interface ICommunityPost extends Document {
  _id: Types.ObjectId;
  communityId: Types.ObjectId;
  authorId: Types.ObjectId;
  /** "post" (a post or a reply) or "repost" (a pointer to another post). */
  kind: "post" | "repost";
  text?: string;
  mediaKind?: "photos" | "video";
  media: ICommunityPostMedia[];
  /** Replies: the post replied to, and every post above it (root first). */
  parentId?: Types.ObjectId;
  ancestors: Types.ObjectId[];
  /** Reposts: the original post. */
  repostOfId?: Types.ObjectId;
  mentions: { userId: Types.ObjectId; username: string }[];
  replyCount: number;
  likeCount: number;
  repostCount: number;
  /** Deleted by its author or removed by a moderator: the content is gone, the row keeps the thread together. */
  deletedAt?: Date;
  deletedBy?: "author" | "moderator";
  /** Phase W-2: the post's copy on IPFS. */
  ipfs?: IPostIpfs | null;
  /** Phase W-2: set when the author made it a paid post. */
  paidPostId?: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const postMediaSchema = new Schema<ICommunityPostMedia>(
  {
    url: { type: String, required: true },
    publicId: { type: String, required: true },
    width: Number,
    height: Number,
    durationSeconds: Number,
  },
  { _id: false },
);

const communityPostSchema = new Schema<ICommunityPost>(
  {
    communityId: {
      type: Schema.Types.ObjectId,
      ref: "Community",
      required: true,
    },
    authorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    kind: { type: String, enum: ["post", "repost"], default: "post" },
    text: { type: String, maxlength: 1000 },
    mediaKind: { type: String, enum: ["photos", "video"] },
    media: { type: [postMediaSchema], default: [] },
    parentId: { type: Schema.Types.ObjectId, ref: "CommunityPost" },
    ancestors: { type: [Schema.Types.ObjectId], default: [] },
    repostOfId: { type: Schema.Types.ObjectId, ref: "CommunityPost" },
    mentions: {
      type: [{ userId: Schema.Types.ObjectId, username: String, _id: false }],
      default: [],
    },
    replyCount: { type: Number, default: 0 },
    likeCount: { type: Number, default: 0 },
    repostCount: { type: Number, default: 0 },
    deletedAt: Date,
    deletedBy: { type: String, enum: ["author", "moderator"] },
    ipfs: { type: postIpfsSchema, default: null },
    paidPostId: { type: Schema.Types.ObjectId, ref: "PaidPost", default: null },
  },
  { timestamps: true },
);
// Feeds: a community's top-level posts and reposts, newest first.
communityPostSchema.index({
  communityId: 1,
  parentId: 1,
  createdAt: -1,
  _id: -1,
});
// A thread: everything under a post.
communityPostSchema.index({ ancestors: 1, createdAt: 1 });
// One repost per person per post.
communityPostSchema.index(
  { repostOfId: 1, authorId: 1 },
  { unique: true, partialFilterExpression: { kind: "repost" } },
);

export const CommunityPost: Model<ICommunityPost> =
  models.CommunityPost ||
  model<ICommunityPost>("CommunityPost", communityPostSchema);

export interface ICommunityPostLike extends Document {
  _id: Types.ObjectId;
  postId: Types.ObjectId;
  userId: Types.ObjectId;
  createdAt: Date;
}
const likeSchema = new Schema<ICommunityPostLike>(
  {
    postId: {
      type: Schema.Types.ObjectId,
      ref: "CommunityPost",
      required: true,
    },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
likeSchema.index({ postId: 1, userId: 1 }, { unique: true });

export const CommunityPostLike: Model<ICommunityPostLike> =
  models.CommunityPostLike ||
  model<ICommunityPostLike>("CommunityPostLike", likeSchema);

export interface ICommunityBookmark extends Document {
  _id: Types.ObjectId;
  postId: Types.ObjectId;
  userId: Types.ObjectId;
  createdAt: Date;
}
const bookmarkSchema = new Schema<ICommunityBookmark>(
  {
    postId: {
      type: Schema.Types.ObjectId,
      ref: "CommunityPost",
      required: true,
    },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
bookmarkSchema.index({ userId: 1, postId: 1 }, { unique: true });
bookmarkSchema.index({ userId: 1, createdAt: -1, _id: -1 });
bookmarkSchema.index({ postId: 1 });

export const CommunityBookmark: Model<ICommunityBookmark> =
  models.CommunityBookmark ||
  model<ICommunityBookmark>("CommunityBookmark", bookmarkSchema);
