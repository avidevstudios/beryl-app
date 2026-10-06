import { Types, type FilterQuery } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { ChannelProfile } from "@/models/ChannelProfile";
import { ChannelVideo, VideoComment, VideoLike, VideoView, type IChannelVideo } from "@/models/ChannelVideo";
import { Block, Follow } from "@/models/Relationship";
import { User } from "@/models/User";
import { verifyUploadedAsset } from "@/server/services/media.service";
import { destroyResource } from "@/server/services/media/cloudinary";
import {
  createNotification,
  removeNotificationsForVideo,
  removeVideoNotification,
} from "@/server/services/notification.service";
import { rateLimiter } from "@/server/lib/rate-limit";
import { encodeCursor, decodeCursor, cursorFilter } from "@/server/lib/cursor-pagination";
import { videoPosterUrl } from "@/lib/channel-config";
import type { MediaRejectionReason, UploadedAssetRef } from "@/types/media";

/**
 * Phase 13b — channel videos: post, feeds (a channel's own, Following,
 * Explore), likes, flat comments, views.
 *
 * - Only users with a channel can post; the upload uses purpose
 *   "channel_video" (own folder, Cloudinary-verified, ≤ 3 min).
 * - Blocks hide everything both ways: blocked authors' videos never appear
 *   (lists, single video, comments, likes, views refuse them), comments by
 *   blocked people are left out, and counts exclude likes/comments/views by
 *   people with a block against the viewer.
 * - Counters move only together with the row behind them (unique like/view
 *   rows; comment create/delete), so repeated requests can't inflate them.
 * - Notifications (video_like / video_comment) go through the notification
 *   service and are removed with the like, the person's last comment, or
 *   the video.
 */

export const VIDEO_POST_RATE_LIMIT = { limit: 10, windowSeconds: 60 * 60 };
export const VIDEO_LIKE_RATE_LIMIT = { limit: 120, windowSeconds: 60 };
export const VIDEO_COMMENT_RATE_LIMIT = { limit: 30, windowSeconds: 60 };
export const VIDEO_VIEW_RATE_LIMIT = { limit: 300, windowSeconds: 60 };

const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 30;

function toId(id: string | Types.ObjectId): Types.ObjectId {
  return typeof id === "string" ? new Types.ObjectId(id) : id;
}

function clamp(limit: number | undefined, fallback = DEFAULT_LIMIT): number {
  return Math.min(Math.max(limit ?? fallback, 1), MAX_LIMIT);
}

type LeanVideo = Pick<IChannelVideo, "_id" | "authorId" | "media" | "caption" | "likeCount" | "commentCount" | "viewCount" | "createdAt">;

/** Everyone with a block against `viewer`, either direction. */
async function blockedIdsFor(viewer: Types.ObjectId): Promise<Types.ObjectId[]> {
  const blocks = await Block.find({ $or: [{ blockerId: viewer }, { blockedId: viewer }] }).select("blockerId blockedId").lean();
  return blocks.map((b) => (b.blockerId.equals(viewer) ? b.blockedId : b.blockerId));
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

export interface VideoChannelView {
  userId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface VideoPostView {
  videoId: string;
  channel: VideoChannelView;
  url: string;
  posterUrl: string;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
  caption: string | null;
  createdAt: string;
  likeCount: number;
  commentCount: number;
  viewCount: number;
  likedByMe: boolean;
  isMine: boolean;
  /** Whether the viewer follows this channel (for the player's Follow button). */
  followingChannel: boolean;
}

export interface VideoPage {
  items: VideoPostView[];
  nextCursor: string | null;
}

/** Builds views for a page: channel info, the viewer's likes/follows, and counts without blocked people. */
async function toViews(videos: LeanVideo[], viewer: Types.ObjectId, blocked: Types.ObjectId[]): Promise<VideoPostView[]> {
  if (videos.length === 0) return [];
  const videoIds = videos.map((v) => v._id);
  const authorIds = Array.from(new Set(videos.map((v) => v.authorId.toString()))).map((id) => new Types.ObjectId(id));

  const [channels, users, myLikes, follows, blockedCounts] = await Promise.all([
    ChannelProfile.find({ userId: { $in: authorIds } }).select("userId username displayName avatarUrl").lean(),
    User.find({ _id: { $in: authorIds } }).select("avatarUrl name username").lean(),
    VideoLike.find({ videoId: { $in: videoIds }, userId: viewer }).select("videoId").lean(),
    Follow.find({ followerId: viewer, followingId: { $in: authorIds } }).select("followingId").lean(),
    blocked.length ? countsBy(videoIds, blocked) : Promise.resolve(null),
  ]);
  const channelBy = new Map(channels.map((c) => [c.userId.toString(), c]));
  const userBy = new Map(users.map((u) => [u._id.toString(), u]));
  const liked = new Set(myLikes.map((l) => l.videoId.toString()));
  const following = new Set(follows.map((f) => f.followingId.toString()));

  return videos.map((v) => {
    const key = v.authorId.toString();
    const channel = channelBy.get(key);
    const user = userBy.get(key);
    const minus = blockedCounts?.get(v._id.toString()) ?? { likes: 0, comments: 0, views: 0 };
    return {
      videoId: v._id.toString(),
      channel: {
        userId: key,
        username: channel?.username ?? user?.username ?? "",
        displayName: channel?.displayName ?? user?.name ?? "Channel",
        avatarUrl: channel?.avatarUrl ?? user?.avatarUrl ?? null,
      },
      url: v.media.url,
      posterUrl: videoPosterUrl(v.media.url),
      width: v.media.width ?? null,
      height: v.media.height ?? null,
      durationSeconds: v.media.durationSeconds ?? null,
      caption: v.caption ?? null,
      createdAt: v.createdAt.toISOString(),
      likeCount: Math.max(0, v.likeCount - minus.likes),
      commentCount: Math.max(0, v.commentCount - minus.comments),
      viewCount: Math.max(0, v.viewCount - minus.views),
      likedByMe: liked.has(v._id.toString()),
      isMine: v.authorId.equals(viewer),
      followingChannel: following.has(key),
    };
  });
}

/** Per video: how many likes/comments/views come from these (blocked) people — subtracted from the shown counts. */
async function countsBy(videoIds: Types.ObjectId[], people: Types.ObjectId[]) {
  const group = (field: string) => [{ $match: { videoId: { $in: videoIds }, [field]: { $in: people } } }, { $group: { _id: "$videoId", n: { $sum: 1 } } }];
  const [likes, comments, views] = await Promise.all([
    VideoLike.aggregate<{ _id: Types.ObjectId; n: number }>(group("userId")),
    VideoComment.aggregate<{ _id: Types.ObjectId; n: number }>(group("authorId")),
    VideoView.aggregate<{ _id: Types.ObjectId; n: number }>(group("viewerId")),
  ]);
  const out = new Map<string, { likes: number; comments: number; views: number }>();
  const add = (rows: { _id: Types.ObjectId; n: number }[], k: "likes" | "comments" | "views") => {
    for (const r of rows) {
      const entry = out.get(r._id.toString()) ?? { likes: 0, comments: 0, views: 0 };
      entry[k] = r.n;
      out.set(r._id.toString(), entry);
    }
  };
  add(likes, "likes");
  add(comments, "comments");
  add(views, "views");
  return out;
}

/** A video the viewer may see (not across a block), or null. */
async function loadVisible(videoId: string, viewer: Types.ObjectId): Promise<{ video: LeanVideo; blocked: Types.ObjectId[] } | null> {
  if (!Types.ObjectId.isValid(videoId)) return null;
  const [video, blocked] = await Promise.all([
    ChannelVideo.findById(videoId).lean<LeanVideo>(),
    blockedIdsFor(viewer),
  ]);
  if (!video || blocked.some((b) => b.equals(video.authorId))) return null;
  return { video, blocked };
}

async function pageOf(filter: FilterQuery<IChannelVideo>, viewer: Types.ObjectId, blocked: Types.ObjectId[], cursor?: string | null, limit?: number): Promise<VideoPage> {
  const take = clamp(limit);
  const conditions: FilterQuery<IChannelVideo>[] = [filter];
  if (cursor) {
    const decoded = decodeCursor(cursor);
    if (decoded) conditions.push(cursorFilter(decoded));
  }
  const rows = await ChannelVideo.find({ $and: conditions }).sort({ createdAt: -1, _id: -1 }).limit(take + 1).lean<LeanVideo[]>();
  const hasMore = rows.length > take;
  const page = hasMore ? rows.slice(0, take) : rows;
  const last = page[page.length - 1];
  return { items: await toViews(page, viewer, blocked), nextCursor: hasMore && last ? encodeCursor(last.createdAt, last._id) : null };
}

// ---------------------------------------------------------------------------
// Posting, editing, deleting
// ---------------------------------------------------------------------------

export type PostVideoResult =
  | { ok: true; video: VideoPostView }
  | { ok: false; reason: "no_channel" }
  | { ok: false; reason: "rate_limited"; resetAt: Date }
  | { ok: false; reason: "invalid_attachment"; attachmentReason: MediaRejectionReason };

export async function postVideo(userId: string | Types.ObjectId, input: { media: UploadedAssetRef; caption?: string }): Promise<PostVideoResult> {
  await connectToDatabase();
  const author = toId(userId);
  if (!(await ChannelProfile.exists({ userId: author }))) return { ok: false, reason: "no_channel" };

  const limit = await rateLimiter.consume(`video-post:${author}`, VIDEO_POST_RATE_LIMIT.limit, VIDEO_POST_RATE_LIMIT.windowSeconds);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", resetAt: limit.resetAt };

  if (input.media.kind !== "video") return { ok: false, reason: "invalid_attachment", attachmentReason: "kind_not_allowed" };
  const verified = await verifyUploadedAsset(input.media, { purpose: "channel_video", targetId: author, uploaderId: author });
  if (!verified.ok) return { ok: false, reason: "invalid_attachment", attachmentReason: verified.reason };

  const caption = input.caption?.trim() || undefined;
  const created = await ChannelVideo.create({
    authorId: author,
    media: {
      url: verified.attachment.url,
      publicId: input.media.publicId,
      ...(verified.attachment.width ? { width: verified.attachment.width } : {}),
      ...(verified.attachment.height ? { height: verified.attachment.height } : {}),
      ...(verified.attachment.durationSeconds ? { durationSeconds: verified.attachment.durationSeconds } : {}),
      ...(verified.attachment.sizeBytes ? { sizeBytes: verified.attachment.sizeBytes } : {}),
    },
    ...(caption ? { caption } : {}),
  });
  await ChannelProfile.updateOne({ userId: author }, { $inc: { videoCount: 1 } });
  const [view] = await toViews([created.toObject() as unknown as LeanVideo], author, []);
  return { ok: true, video: view! };
}

export async function updateVideoCaption(
  videoId: string,
  userId: string | Types.ObjectId,
  caption: string
): Promise<{ ok: true } | { ok: false; reason: "not_found" }> {
  await connectToDatabase();
  if (!Types.ObjectId.isValid(videoId)) return { ok: false, reason: "not_found" };
  const trimmed = caption.trim();
  const result = await ChannelVideo.updateOne(
    { _id: new Types.ObjectId(videoId), authorId: toId(userId) },
    trimmed ? { $set: { caption: trimmed } } : { $unset: { caption: "" } }
  );
  return result.matchedCount === 0 ? { ok: false, reason: "not_found" } : { ok: true };
}

/** The owner deletes a video: its comments, likes, views and notifications go, and the file leaves Cloudinary. */
export async function deleteVideo(videoId: string, userId: string | Types.ObjectId): Promise<{ ok: true } | { ok: false; reason: "not_found" }> {
  await connectToDatabase();
  if (!Types.ObjectId.isValid(videoId)) return { ok: false, reason: "not_found" };
  const owner = toId(userId);
  // Ownership first, then the delete by _id alone: only one of several concurrent deletes gets the document.
  const video = await ChannelVideo.findOne({ _id: new Types.ObjectId(videoId), authorId: owner }).select("_id").lean();
  if (!video) return { ok: false, reason: "not_found" };
  const deleted = await ChannelVideo.findOneAndDelete({ _id: video._id }).lean<LeanVideo>();
  if (!deleted) return { ok: false, reason: "not_found" };

  await Promise.all([
    VideoLike.deleteMany({ videoId: deleted._id }),
    VideoComment.deleteMany({ videoId: deleted._id }),
    VideoView.deleteMany({ videoId: deleted._id }),
    removeNotificationsForVideo(deleted._id),
  ]);
  // Recounted rather than decremented, so the channel's video count can never drift.
  await ChannelProfile.updateOne({ userId: owner }, { $set: { videoCount: await ChannelVideo.countDocuments({ authorId: owner }) } });
  destroyResource(deleted.media.publicId, "video").catch(() => {});
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** A channel's videos, newest first — nothing across a block. */
export async function listChannelVideos(
  username: string,
  userId: string | Types.ObjectId,
  options: { cursor?: string | null; limit?: number } = {}
): Promise<{ ok: true; page: VideoPage } | { ok: false; reason: "not_found" }> {
  await connectToDatabase();
  const viewer = toId(userId);
  const channel = await ChannelProfile.findOne({ username: username.toLowerCase() }).select("userId").lean();
  if (!channel) return { ok: false, reason: "not_found" };
  const blocked = await blockedIdsFor(viewer);
  if (blocked.some((b) => b.equals(channel.userId))) return { ok: false, reason: "not_found" };
  return { ok: true, page: await pageOf({ authorId: channel.userId }, viewer, blocked, options.cursor, options.limit) };
}

/** Following: channels I follow. Explore: every channel. Both newest first, blocked people left out. */
export async function getVideoFeed(
  userId: string | Types.ObjectId,
  tab: "following" | "explore",
  options: { cursor?: string | null; limit?: number } = {}
): Promise<VideoPage> {
  await connectToDatabase();
  const viewer = toId(userId);
  const blocked = await blockedIdsFor(viewer);
  if (tab === "following") {
    const follows = await Follow.find({ followerId: viewer }).select("followingId").lean();
    const ids = follows.map((f) => f.followingId as Types.ObjectId).filter((id) => !blocked.some((b) => b.equals(id)));
    if (ids.length === 0) return { items: [], nextCursor: null };
    return pageOf({ authorId: { $in: ids } }, viewer, blocked, options.cursor, options.limit);
  }
  return pageOf(blocked.length ? { authorId: { $nin: blocked } } : {}, viewer, blocked, options.cursor, options.limit);
}

export async function getVideo(videoId: string, userId: string | Types.ObjectId): Promise<VideoPostView | null> {
  await connectToDatabase();
  const viewer = toId(userId);
  const found = await loadVisible(videoId, viewer);
  if (!found) return null;
  const [view] = await toViews([found.video], viewer, found.blocked);
  return view ?? null;
}

// ---------------------------------------------------------------------------
// Likes
// ---------------------------------------------------------------------------

export type LikeResult =
  | { ok: true; liked: boolean; likeCount: number }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "rate_limited"; resetAt: Date };

/** Like or unlike (idempotent): the count moves only when a like row is actually inserted or removed. */
export async function setVideoLike(videoId: string, userId: string | Types.ObjectId, like: boolean): Promise<LikeResult> {
  await connectToDatabase();
  const viewer = toId(userId);
  const limit = await rateLimiter.consume(`video-like:${viewer}`, VIDEO_LIKE_RATE_LIMIT.limit, VIDEO_LIKE_RATE_LIMIT.windowSeconds);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", resetAt: limit.resetAt };
  const found = await loadVisible(videoId, viewer);
  if (!found) return { ok: false, reason: "not_found" };
  const { video } = found;

  if (like) {
    const inserted = await VideoLike.updateOne(
      { videoId: video._id, userId: viewer },
      { $setOnInsert: { videoId: video._id, userId: viewer } },
      { upsert: true }
    ).catch((err: { code?: number }) => {
      if (err.code === 11000) return { upsertedCount: 0 }; // a concurrent like won
      throw err;
    });
    if (inserted.upsertedCount > 0) {
      await ChannelVideo.updateOne({ _id: video._id }, { $inc: { likeCount: 1 } });
      if (!video.authorId.equals(viewer)) {
        await createNotification({ recipientId: video.authorId, actorId: viewer, type: "video_like", videoId: video._id });
      }
    }
  } else {
    const removed = await VideoLike.deleteOne({ videoId: video._id, userId: viewer });
    if (removed.deletedCount > 0) {
      await ChannelVideo.updateOne({ _id: video._id, likeCount: { $gt: 0 } }, { $inc: { likeCount: -1 } });
      await removeVideoNotification("video_like", video.authorId, viewer, video._id);
    }
  }
  const fresh = await ChannelVideo.findById(video._id).select("likeCount").lean();
  return { ok: true, liked: like, likeCount: fresh?.likeCount ?? 0 };
}

// ---------------------------------------------------------------------------
// Comments
// ---------------------------------------------------------------------------

export interface VideoCommentView {
  commentId: string;
  author: { userId: string; name: string; username: string; avatarUrl: string | null };
  text: string;
  createdAt: string;
  /** The comment's author or the video's owner. */
  canDelete: boolean;
}

export type AddCommentResult =
  | { ok: true; comment: VideoCommentView }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "rate_limited"; resetAt: Date };

export async function addVideoComment(videoId: string, userId: string | Types.ObjectId, text: string): Promise<AddCommentResult> {
  await connectToDatabase();
  const viewer = toId(userId);
  const limit = await rateLimiter.consume(`video-comment:${viewer}`, VIDEO_COMMENT_RATE_LIMIT.limit, VIDEO_COMMENT_RATE_LIMIT.windowSeconds);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", resetAt: limit.resetAt };
  const found = await loadVisible(videoId, viewer);
  if (!found) return { ok: false, reason: "not_found" };

  const comment = await VideoComment.create({ videoId: found.video._id, authorId: viewer, text: text.trim() });
  await ChannelVideo.updateOne({ _id: found.video._id }, { $inc: { commentCount: 1 } });
  if (!found.video.authorId.equals(viewer)) {
    await createNotification({ recipientId: found.video.authorId, actorId: viewer, type: "video_comment", videoId: found.video._id });
  }
  const user = await User.findById(viewer).select("name username avatarUrl").lean();
  return {
    ok: true,
    comment: {
      commentId: comment._id.toString(),
      author: { userId: viewer.toString(), name: user?.name ?? "", username: user?.username ?? "", avatarUrl: user?.avatarUrl ?? null },
      text: comment.text,
      createdAt: comment.createdAt.toISOString(),
      canDelete: true,
    },
  };
}

/** Newest first; comments by people with a block against the viewer are left out. */
export async function listVideoComments(
  videoId: string,
  userId: string | Types.ObjectId,
  options: { cursor?: string | null; limit?: number } = {}
): Promise<{ ok: true; items: VideoCommentView[]; nextCursor: string | null } | { ok: false; reason: "not_found" }> {
  await connectToDatabase();
  const viewer = toId(userId);
  const found = await loadVisible(videoId, viewer);
  if (!found) return { ok: false, reason: "not_found" };

  const take = clamp(options.limit, 20);
  const conditions: FilterQuery<unknown>[] = [{ videoId: found.video._id }];
  if (found.blocked.length) conditions.push({ authorId: { $nin: found.blocked } });
  if (options.cursor) {
    const decoded = decodeCursor(options.cursor);
    if (decoded) conditions.push(cursorFilter(decoded));
  }
  const rows = await VideoComment.find({ $and: conditions }).sort({ createdAt: -1, _id: -1 }).limit(take + 1).lean();
  const hasMore = rows.length > take;
  const page = hasMore ? rows.slice(0, take) : rows;
  const users = await User.find({ _id: { $in: page.map((c) => c.authorId) } }).select("name username avatarUrl").lean();
  const byId = new Map(users.map((u) => [u._id.toString(), u]));
  const isOwner = found.video.authorId.equals(viewer);
  const last = page[page.length - 1];
  return {
    ok: true,
    items: page.map((c) => {
      const u = byId.get(c.authorId.toString());
      return {
        commentId: c._id.toString(),
        author: { userId: c.authorId.toString(), name: u?.name ?? "Someone", username: u?.username ?? "", avatarUrl: u?.avatarUrl ?? null },
        text: c.text,
        createdAt: c.createdAt.toISOString(),
        canDelete: isOwner || c.authorId.equals(viewer),
      };
    }),
    nextCursor: hasMore && last ? encodeCursor(last.createdAt, last._id) : null,
  };
}

/** The comment's author or the video's owner. Someone's last comment on a video takes their notification with it. */
export async function deleteVideoComment(
  videoId: string,
  commentId: string,
  userId: string | Types.ObjectId
): Promise<{ ok: true } | { ok: false; reason: "not_found" | "forbidden" }> {
  await connectToDatabase();
  const viewer = toId(userId);
  if (!Types.ObjectId.isValid(commentId) || !Types.ObjectId.isValid(videoId)) return { ok: false, reason: "not_found" };
  const comment = await VideoComment.findOne({ _id: new Types.ObjectId(commentId), videoId: new Types.ObjectId(videoId) }).lean();
  if (!comment) return { ok: false, reason: "not_found" };
  const video = await ChannelVideo.findById(comment.videoId).select("authorId").lean();
  if (!video) return { ok: false, reason: "not_found" };
  if (!comment.authorId.equals(viewer) && !video.authorId.equals(viewer)) return { ok: false, reason: "forbidden" };

  const removed = await VideoComment.deleteOne({ _id: comment._id });
  if (removed.deletedCount === 0) return { ok: false, reason: "not_found" };
  await ChannelVideo.updateOne({ _id: video._id, commentCount: { $gt: 0 } }, { $inc: { commentCount: -1 } });
  if (!(await VideoComment.exists({ videoId: video._id, authorId: comment.authorId }))) {
    await removeVideoNotification("video_comment", video.authorId, comment.authorId, video._id);
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

export type VideoViewResult = { ok: true } | { ok: false; reason: "not_found" } | { ok: false; reason: "rate_limited"; resetAt: Date };

/** One view per viewer per video (the client sends it after ~3 s of playback). The owner's own views don't count. */
export async function recordVideoView(videoId: string, userId: string | Types.ObjectId): Promise<VideoViewResult> {
  await connectToDatabase();
  const viewer = toId(userId);
  const limit = await rateLimiter.consume(`video-view:${viewer}`, VIDEO_VIEW_RATE_LIMIT.limit, VIDEO_VIEW_RATE_LIMIT.windowSeconds);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", resetAt: limit.resetAt };
  const found = await loadVisible(videoId, viewer);
  if (!found) return { ok: false, reason: "not_found" };
  if (found.video.authorId.equals(viewer)) return { ok: true };

  const inserted = await VideoView.updateOne(
    { videoId: found.video._id, viewerId: viewer },
    { $setOnInsert: { videoId: found.video._id, viewerId: viewer } },
    { upsert: true }
  ).catch((err: { code?: number }) => {
    if (err.code === 11000) return { upsertedCount: 0 };
    throw err;
  });
  if (inserted.upsertedCount > 0) await ChannelVideo.updateOne({ _id: found.video._id }, { $inc: { viewCount: 1 } });
  return { ok: true };
}
