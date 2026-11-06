import { ipfsView, onPostGone, PENDING_IPFS, schedulePostPin, type PostIpfsView } from "@/server/services/ipfs/ipfs.service";
import { withRealmHidden } from "@/server/demo/realm";
import { paidViewsFor, type PaidPostView } from "@/server/beryva/creator/post-views";
import { Types, type FilterQuery } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { ChannelProfile } from "@/models/ChannelProfile";
import { ChannelVideo, VideoComment, VideoHide, VideoLike, VideoShare, VideoView, type IChannelVideo } from "@/models/ChannelVideo";
import { Report } from "@/models/Misc";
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
import { MAX_PHOTOS_PER_POST, videoPosterUrl, type ReportReason } from "@/lib/channel-config";
import type { MediaRejectionReason, UploadedAssetRef } from "@/types/media";
import { checkSongChoice, countSongUse, songsForChoices, type PostSongView } from "@/server/services/song.service";
import type { ISongChoice } from "@/models/Song";
import type { SongChoice } from "@/lib/song-config";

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
export const VIDEO_SHARE_RATE_LIMIT = { limit: 60, windowSeconds: 60 };
export const VIDEO_HIDE_RATE_LIMIT = { limit: 60, windowSeconds: 60 };
export const VIDEO_REPORT_RATE_LIMIT = { limit: 20, windowSeconds: 60 * 60 };

const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 30;

function toId(id: string | Types.ObjectId): Types.ObjectId {
  return typeof id === "string" ? new Types.ObjectId(id) : id;
}

function clamp(limit: number | undefined, fallback = DEFAULT_LIMIT): number {
  return Math.min(Math.max(limit ?? fallback, 1), MAX_LIMIT);
}

type LeanVideo = Pick<
  IChannelVideo,
  "_id" | "authorId" | "kind" | "media" | "photos" | "caption" | "likeCount" | "commentCount" | "viewCount" | "shareCount" | "song" | "createdAt" | "ipfs" | "paidPostId"
>;

/** Everyone with a block against `viewer`, either direction. */
async function blockedIdsFor(viewer: Types.ObjectId): Promise<Types.ObjectId[]> {
  const blocks = await Block.find({ $or: [{ blockerId: viewer }, { blockedId: viewer }] }).select("blockerId blockedId").lean();
  // Phase DEMO: demo and real accounts are hidden from each other like a block (server/demo/realm.ts).
  return withRealmHidden(viewer, blocks.map((b) => (b.blockerId.equals(viewer) ? b.blockedId : b.blockerId)));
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

export interface PostPhotoView {
  url: string;
  width: number | null;
  height: number | null;
}

export interface VideoPostView {
  videoId: string;
  /** Phase C-1: "video", or "photos" (1 to 10 photos, no sound). */
  kind: "video" | "photos";
  channel: VideoChannelView;
  /** The video, or the first photo of a photo post. */
  url: string;
  /** Photo posts only; empty for videos. */
  photos: PostPhotoView[];
  posterUrl: string;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
  caption: string | null;
  createdAt: string;
  likeCount: number;
  commentCount: number;
  viewCount: number;
  shareCount: number;
  likedByMe: boolean;
  isMine: boolean;
  /** Whether the viewer follows this channel (for the player's Follow button). */
  followingChannel: boolean;
  /** Phase C-3: the song and how it plays, or null for "Original sound" (no song, or the song was turned off). */
  song: PostSongView | null;
  /** Phase W-2: "Stored on IPFS" (CIDs and gateway links). */
  ipfs: PostIpfsView | null;
  /** Phase W-2: a paid post. While it's locked, url, photos and posterUrl are the blurred preview only. */
  paid: PaidPostView | null;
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

  const [channels, users, myLikes, follows, blockedCounts, songs, paid] = await Promise.all([
    ChannelProfile.find({ userId: { $in: authorIds } }).select("userId username displayName avatarUrl").lean(),
    User.find({ _id: { $in: authorIds } }).select("avatarUrl name username").lean(),
    VideoLike.find({ videoId: { $in: videoIds }, userId: viewer }).select("videoId").lean(),
    Follow.find({ followerId: viewer, followingId: { $in: authorIds } }).select("followingId").lean(),
    blocked.length ? countsBy(videoIds, blocked) : Promise.resolve(null),
    songsForChoices(videos.map((v) => v.song)),
    paidViewsFor(viewer, videos.map((v) => v.paidPostId)),
  ]);
  const channelBy = new Map(channels.map((c) => [c.userId.toString(), c]));
  const userBy = new Map(users.map((u) => [u._id.toString(), u]));
  const liked = new Set(myLikes.map((l) => l.videoId.toString()));
  const following = new Set(follows.map((f) => f.followingId.toString()));

  return videos.map((v, index) => {
    const key = v.authorId.toString();
    const channel = channelBy.get(key);
    const user = userBy.get(key);
    const minus = blockedCounts?.get(v._id.toString()) ?? { likes: 0, comments: 0, views: 0 };
    const isPhotos = v.kind === "photos";
    const paidView = v.paidPostId ? (paid.get(v.paidPostId.toString()) ?? null) : null;
    // Phase W-2: a paid post's originals are gone from Cloudinary; locked it shows only the preview, unlocked the gated links.
    const mediaUrl = (i: number, own: string) => (paidView ? (paidView.unlocked ? (paidView.mediaUrls[i] ?? "") : (paidView.previewUrl ?? "")) : own);
    const shownPhotos = paidView && !paidView.unlocked ? (v.photos ?? []).slice(0, 1) : (v.photos ?? []);
    const photos = isPhotos ? shownPhotos.map((p, i) => ({ url: mediaUrl(i, p.url), width: p.width ?? null, height: p.height ?? null })) : [];
    const first = photos[0];
    return {
      videoId: v._id.toString(),
      kind: isPhotos ? ("photos" as const) : ("video" as const),
      channel: {
        userId: key,
        username: channel?.username ?? user?.username ?? "",
        displayName: channel?.displayName ?? user?.name ?? "Channel",
        avatarUrl: channel?.avatarUrl ?? user?.avatarUrl ?? null,
      },
      url: isPhotos ? (first?.url ?? "") : mediaUrl(0, v.media?.url ?? ""),
      photos,
      posterUrl: isPhotos ? (first?.url ?? "") : paidView ? (paidView.previewUrl ?? "") : videoPosterUrl(v.media?.url ?? ""),
      width: isPhotos ? (first?.width ?? null) : (v.media?.width ?? null),
      height: isPhotos ? (first?.height ?? null) : (v.media?.height ?? null),
      durationSeconds: isPhotos ? null : (v.media?.durationSeconds ?? null),
      caption: v.caption ?? null,
      createdAt: v.createdAt.toISOString(),
      likeCount: Math.max(0, v.likeCount - minus.likes),
      commentCount: Math.max(0, v.commentCount - minus.comments),
      viewCount: Math.max(0, v.viewCount - minus.views),
      shareCount: v.shareCount ?? 0,
      likedByMe: liked.has(v._id.toString()),
      isMine: v.authorId.equals(viewer),
      followingChannel: following.has(key),
      song: songs[index] ?? null,
      ipfs: ipfsView(v.ipfs),
      paid: paidView,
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
  | { ok: false; reason: "no_channel" | "song_unavailable" | "invalid_song_clip" }
  | { ok: false; reason: "rate_limited"; resetAt: Date }
  | { ok: false; reason: "invalid_attachment"; attachmentReason: MediaRejectionReason };

export interface PostInput {
  /** A video post. */
  media?: UploadedAssetRef;
  /** Phase C-1: a photo post, 1 to MAX_PHOTOS_PER_POST photos in order. */
  photos?: UploadedAssetRef[];
  caption?: string;
  /** Phase C-3: a song from the library. */
  song?: SongChoice;
}

/**
 * Posts a video or a photo post to your channel. Every file is verified on
 * Cloudinary (own folder, right kind and size); a photo post is all or
 * nothing: if one photo fails, nothing is posted.
 */
export async function postVideo(userId: string | Types.ObjectId, input: PostInput): Promise<PostVideoResult> {
  await connectToDatabase();
  const author = toId(userId);
  if (!(await ChannelProfile.exists({ userId: author }))) return { ok: false, reason: "no_channel" };

  const limit = await rateLimiter.consume(`video-post:${author}`, VIDEO_POST_RATE_LIMIT.limit, VIDEO_POST_RATE_LIMIT.windowSeconds);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", resetAt: limit.resetAt };

  let song: ISongChoice | undefined;
  if (input.song) {
    const checked = await checkSongChoice(input.song);
    if (!checked.ok) return { ok: false, reason: checked.reason };
    song = checked.choice;
  }

  if (input.photos) return postPhotos(author, input.photos, input.caption, song);
  if (!input.media || input.media.kind !== "video") return { ok: false, reason: "invalid_attachment", attachmentReason: "kind_not_allowed" };
  const verified = await verifyUploadedAsset(input.media, { purpose: "channel_video", targetId: author, uploaderId: author });
  if (!verified.ok) return { ok: false, reason: "invalid_attachment", attachmentReason: verified.reason };

  const caption = input.caption?.trim() || undefined;
  const created = await ChannelVideo.create({
    authorId: author,
    kind: "video",
    media: {
      url: verified.attachment.url,
      publicId: input.media.publicId,
      ...(verified.attachment.width ? { width: verified.attachment.width } : {}),
      ...(verified.attachment.height ? { height: verified.attachment.height } : {}),
      ...(verified.attachment.durationSeconds ? { durationSeconds: verified.attachment.durationSeconds } : {}),
      ...(verified.attachment.sizeBytes ? { sizeBytes: verified.attachment.sizeBytes } : {}),
    },
    ...(caption ? { caption } : {}),
    ...(song ? { song } : {}),
    ipfs: PENDING_IPFS,
  });
  schedulePostPin("channel_post", created._id);
  await ChannelProfile.updateOne({ userId: author }, { $inc: { videoCount: 1 } });
  await countSongUse(song?.songId, 1);
  const [view] = await toViews([created.toObject() as unknown as LeanVideo], author, []);
  return { ok: true, video: view! };
}

async function postPhotos(author: Types.ObjectId, refs: UploadedAssetRef[], caption?: string, song?: ISongChoice): Promise<PostVideoResult> {
  if (refs.length < 1 || refs.length > MAX_PHOTOS_PER_POST) return { ok: false, reason: "invalid_attachment", attachmentReason: "too_many_attachments" };
  if (refs.some((r) => r.kind !== "image")) return { ok: false, reason: "invalid_attachment", attachmentReason: "kind_not_allowed" };
  if (new Set(refs.map((r) => r.publicId)).size !== refs.length) return { ok: false, reason: "invalid_attachment", attachmentReason: "invalid_context" };

  const results = await Promise.all(refs.map((r) => verifyUploadedAsset(r, { purpose: "channel_post_photo", targetId: author, uploaderId: author })));
  const failed = results.find((r) => !r.ok);
  if (failed && !failed.ok) return { ok: false, reason: "invalid_attachment", attachmentReason: failed.reason };

  const photos = results.map((r, i) => {
    const a = r.ok ? r.attachment : null;
    return {
      url: a!.url,
      publicId: refs[i]!.publicId,
      ...(a?.width ? { width: a.width } : {}),
      ...(a?.height ? { height: a.height } : {}),
    };
  });
  const trimmed = caption?.trim() || undefined;
  const created = await ChannelVideo.create({ authorId: author, kind: "photos", photos, ...(trimmed ? { caption: trimmed } : {}), ...(song ? { song } : {}), ipfs: PENDING_IPFS });
  schedulePostPin("channel_post", created._id);
  await ChannelProfile.updateOne({ userId: author }, { $inc: { videoCount: 1 } });
  await countSongUse(song?.songId, 1);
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
  return (await destroyVideo(video._id)) ? { ok: true } : { ok: false, reason: "not_found" };
}

/**
 * Phase A-1: Beryl's moderators remove a post (the admin console checks
 * the role and writes the audit log). Its open reports are closed as
 * reviewed. Returns the author, to notify them.
 */
export async function removeVideoByBeryl(videoId: string): Promise<{ ok: true; authorId: Types.ObjectId } | { ok: false; reason: "not_found" }> {
  await connectToDatabase();
  if (!Types.ObjectId.isValid(videoId)) return { ok: false, reason: "not_found" };
  const deleted = await destroyVideo(new Types.ObjectId(videoId));
  if (!deleted) return { ok: false, reason: "not_found" };
  await Report.updateMany({ targetType: "video", targetId: deleted._id, status: "open" }, { $set: { status: "reviewed", resolution: "removed", resolvedAt: new Date() } });
  return { ok: true, authorId: deleted.authorId };
}

/** Deletes a post and everything hanging off it. Only one of several concurrent deletes gets the document. */
async function destroyVideo(videoId: Types.ObjectId): Promise<LeanVideo | null> {
  const deleted = await ChannelVideo.findOneAndDelete({ _id: videoId }).lean<LeanVideo>();
  if (!deleted) return null;
  const owner = deleted.authorId;

  await Promise.all([
    VideoLike.deleteMany({ videoId: deleted._id }),
    VideoComment.deleteMany({ videoId: deleted._id }),
    VideoView.deleteMany({ videoId: deleted._id }),
    VideoShare.deleteMany({ videoId: deleted._id }),
    VideoHide.deleteMany({ videoId: deleted._id }),
    removeNotificationsForVideo(deleted._id),
  ]);
  // Recounted rather than decremented, so the channel's video count can never drift.
  await ChannelProfile.updateOne({ userId: owner }, { $set: { videoCount: await ChannelVideo.countDocuments({ authorId: owner }) } });
  await countSongUse(deleted.song?.songId, -1);
  // Reports stay for review even after the post is gone.
  if (deleted.media) destroyResource(deleted.media.publicId, "video").catch(() => {});
  for (const photo of deleted.photos ?? []) destroyResource(photo.publicId, "image").catch(() => {});
  // Phase W-2: its IPFS copy is unpinned (and a paid post's encrypted files and preview go).
  await onPostGone("channel_post", deleted._id, deleted.ipfs, deleted.paidPostId);
  return deleted;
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

/**
 * Following: channels I follow, newest first.
 * Explore (Phase C-1): every channel, ranked by recent engagement (see
 * explorePage), without posts I hid or reported, and with posts I've
 * already watched (and my own) after the ones I haven't.
 * Blocked people are left out of both.
 */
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
  return explorePage(viewer, blocked, options.cursor, options.limit);
}

// Explore ranking: (1 + 2 x likes + comments + 2 x shares) / (age in hours + 2) ^ 1.5.
// Newer posts and posts with more likes come first; the score decays with age,
// so a popular post doesn't stay on top for ever.
const EXPLORE_GRAVITY = 1.5;

interface ExploreCursor {
  /** The moment the first page was ranked: later pages use the same snapshot. */
  asOf: number;
  offset: number;
}

function encodeExploreCursor(c: ExploreCursor): string {
  return Buffer.from(JSON.stringify({ a: c.asOf, o: c.offset })).toString("base64url");
}

function decodeExploreCursor(raw: string | null | undefined): ExploreCursor | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as { a?: unknown; o?: unknown };
    if (typeof parsed.a !== "number" || typeof parsed.o !== "number" || !Number.isInteger(parsed.o) || parsed.o < 0) return null;
    return { asOf: parsed.a, offset: parsed.o };
  } catch {
    return null;
  }
}

async function explorePage(viewer: Types.ObjectId, blocked: Types.ObjectId[], cursor?: string | null, limit?: number): Promise<VideoPage> {
  const take = clamp(limit);
  const decoded = decodeExploreCursor(cursor);
  // A snapshot keeps paging stable: posts, and views recorded, after the first page don't reshuffle later pages.
  const asOf = new Date(decoded?.asOf ?? Date.now());
  const offset = decoded?.offset ?? 0;

  const hidden = await VideoHide.find({ userId: viewer }).select("videoId").lean();
  const match: FilterQuery<IChannelVideo> = { createdAt: { $lte: asOf } };
  if (blocked.length) match.authorId = { $nin: blocked };
  if (hidden.length) match._id = { $nin: hidden.map((h) => h.videoId) };

  const rows = await ChannelVideo.aggregate<LeanVideo>([
    { $match: match },
    {
      $lookup: {
        from: VideoView.collection.name,
        let: { vid: "$_id" },
        pipeline: [
          { $match: { $expr: { $and: [{ $eq: ["$videoId", "$$vid"] }, { $eq: ["$viewerId", viewer] }] }, createdAt: { $lte: asOf } } },
          { $limit: 1 },
          { $project: { _id: 1 } },
        ],
        as: "seenBy",
      },
    },
    {
      $addFields: {
        seen: { $cond: [{ $or: [{ $gt: [{ $size: "$seenBy" }, 0] }, { $eq: ["$authorId", viewer] }] }, 1, 0] },
        score: {
          $divide: [
            {
              $add: [
                1,
                { $multiply: [{ $ifNull: ["$likeCount", 0] }, 2] },
                { $ifNull: ["$commentCount", 0] },
                { $multiply: [{ $ifNull: ["$shareCount", 0] }, 2] },
              ],
            },
            { $pow: [{ $add: [{ $divide: [{ $subtract: [asOf, "$createdAt"] }, 3_600_000] }, 2] }, EXPLORE_GRAVITY] },
          ],
        },
      },
    },
    { $sort: { seen: 1, score: -1, createdAt: -1, _id: -1 } },
    { $skip: offset },
    { $limit: take + 1 },
    { $project: { seenBy: 0, seen: 0, score: 0 } },
  ]);
  const hasMore = rows.length > take;
  const page = hasMore ? rows.slice(0, take) : rows;
  return {
    items: await toViews(page, viewer, blocked),
    nextCursor: hasMore ? encodeExploreCursor({ asOf: asOf.getTime(), offset: offset + take }) : null,
  };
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

/** One view per viewer per post (the client sends it after VIEW_AFTER_SECONDS on screen). The owner's own views don't count. */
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

// ---------------------------------------------------------------------------
// Phase C-1: shares, "Not interested", reports
// ---------------------------------------------------------------------------

export type ShareResult =
  | { ok: true; shareCount: number }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "rate_limited"; resetAt: Date };

/** Counts a share once per person per post (sharing again does nothing). */
export async function recordVideoShare(videoId: string, userId: string | Types.ObjectId): Promise<ShareResult> {
  await connectToDatabase();
  const viewer = toId(userId);
  const limit = await rateLimiter.consume(`video-share:${viewer}`, VIDEO_SHARE_RATE_LIMIT.limit, VIDEO_SHARE_RATE_LIMIT.windowSeconds);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", resetAt: limit.resetAt };
  const found = await loadVisible(videoId, viewer);
  if (!found) return { ok: false, reason: "not_found" };

  const inserted = await VideoShare.updateOne(
    { videoId: found.video._id, userId: viewer },
    { $setOnInsert: { videoId: found.video._id, userId: viewer } },
    { upsert: true }
  ).catch((err: { code?: number }) => {
    if (err.code === 11000) return { upsertedCount: 0 };
    throw err;
  });
  if (inserted.upsertedCount > 0) await ChannelVideo.updateOne({ _id: found.video._id }, { $inc: { shareCount: 1 } });
  const fresh = await ChannelVideo.findById(found.video._id).select("shareCount").lean();
  return { ok: true, shareCount: fresh?.shareCount ?? 0 };
}

export type HideResult = { ok: true } | { ok: false; reason: "not_found" | "own_post" } | { ok: false; reason: "rate_limited"; resetAt: Date };

/** "Not interested": the post leaves this person's Explore. Not for your own posts. */
export async function hideVideo(videoId: string, userId: string | Types.ObjectId): Promise<HideResult> {
  await connectToDatabase();
  const viewer = toId(userId);
  const limit = await rateLimiter.consume(`video-hide:${viewer}`, VIDEO_HIDE_RATE_LIMIT.limit, VIDEO_HIDE_RATE_LIMIT.windowSeconds);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", resetAt: limit.resetAt };
  const found = await loadVisible(videoId, viewer);
  if (!found) return { ok: false, reason: "not_found" };
  if (found.video.authorId.equals(viewer)) return { ok: false, reason: "own_post" };
  await hideFor(viewer, found.video._id);
  return { ok: true };
}

async function hideFor(viewer: Types.ObjectId, videoId: Types.ObjectId) {
  await VideoHide.updateOne({ userId: viewer, videoId }, { $setOnInsert: { userId: viewer, videoId } }, { upsert: true }).catch((err: { code?: number }) => {
    if (err.code !== 11000) throw err;
  });
}

export type ReportResult = { ok: true } | { ok: false; reason: "not_found" | "own_post" } | { ok: false; reason: "rate_limited"; resetAt: Date };

/**
 * Stores a report for review (the existing Report collection, status "open").
 * One open report per person per post: reporting again updates the reason.
 * The post also leaves the reporter's Explore.
 */
export async function reportVideo(
  videoId: string,
  userId: string | Types.ObjectId,
  input: { reason: ReportReason; details?: string }
): Promise<ReportResult> {
  await connectToDatabase();
  const viewer = toId(userId);
  const limit = await rateLimiter.consume(`video-report:${viewer}`, VIDEO_REPORT_RATE_LIMIT.limit, VIDEO_REPORT_RATE_LIMIT.windowSeconds);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", resetAt: limit.resetAt };
  const found = await loadVisible(videoId, viewer);
  if (!found) return { ok: false, reason: "not_found" };
  if (found.video.authorId.equals(viewer)) return { ok: false, reason: "own_post" };

  const details = input.details?.trim() || undefined;
  await Report.updateOne(
    { reporterId: viewer, targetType: "video", targetId: found.video._id, status: "open" },
    {
      $set: { reason: input.reason, ...(details ? { details } : {}) },
      ...(details ? {} : { $unset: { details: "" } }),
    },
    { upsert: true }
  );
  await hideFor(viewer, found.video._id);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Phase C-3: posts that use a song (its page)
// ---------------------------------------------------------------------------

/** Posts using a song, newest first, nothing across a block. */
export async function listPostsWithSong(
  songId: string,
  userId: string | Types.ObjectId,
  options: { cursor?: string | null; limit?: number } = {}
): Promise<VideoPage> {
  await connectToDatabase();
  if (!Types.ObjectId.isValid(songId)) return { items: [], nextCursor: null };
  const viewer = toId(userId);
  const blocked = await blockedIdsFor(viewer);
  const filter: FilterQuery<IChannelVideo> = { "song.songId": new Types.ObjectId(songId) };
  if (blocked.length) filter.authorId = { $nin: blocked };
  return pageOf(filter, viewer, blocked, options.cursor, options.limit);
}
