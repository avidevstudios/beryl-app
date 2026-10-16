import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Status, StatusView, type IStatus, type StatusAudience } from "@/models/Status";
import { Follow } from "@/models/Relationship";
import { User } from "@/models/User";
import {
  getRelationshipState,
  getRelationshipStates,
  resolveCanMessage,
  resolveCanViewStatus,
  canMessage,
} from "@/server/services/relationship.service";
import { verifyUploadedAsset } from "@/server/services/media.service";
import { destroyResource } from "@/server/services/media/cloudinary";
import { findOrCreateChat, getChatIfParticipant } from "@/server/services/chat.service";
import { createChatMessage, type MessageView } from "@/server/services/message.service";
import { rateLimiter } from "@/server/lib/rate-limit";
import {
  MAX_ACTIVE_STATUSES,
  MAX_STATUS_AUDIENCE,
  STATUS_BACKGROUNDS,
  STATUS_LIFETIME_HOURS,
} from "@/lib/status-config";
import type { MediaRejectionReason, UploadedAssetRef } from "@/types/media";
import type { RelationshipState } from "@/types/relationship";
import { checkSongChoice, countSongUse, songsForChoices, type PostSongView } from "@/server/services/song.service";
import type { ISongChoice } from "@/models/Song";
import type { SongChoice } from "@/lib/song-config";

/**
 * Phase 13a — status updates (text, photo, video) that disappear 24 h after
 * posting.
 *
 * - Expiry: every read filters `expiresAt > now`. The TTL index on Status
 *   only cleans up afterwards (its reaper can lag by minutes).
 * - Audience (per status): friends (default), followers, or selected
 *   friends — checked at READ time with resolveCanViewStatus, never across
 *   a block, so unfriending / unfollowing / blocking removes access at once.
 * - Media: the shared signed direct-upload flow with purpose "status"
 *   (pinned folder per user, verified against Cloudinary, ≤ 60 s video).
 *   Only statuses the viewer may see are returned, so every media URL in a
 *   response is authorized.
 * - Views: one per viewer (unique index); the author's own views don't
 *   count; only the author can list viewers.
 * - Replies: a private message to the author that quotes the status
 *   (Message.statusReply), allowed only when canMessage allows it.
 * - No notifications and no realtime fan-out (the page refreshes itself).
 */

export const STATUS_CREATE_RATE_LIMIT = { limit: 20, windowSeconds: 60 * 60 };
export const STATUS_VIEW_RATE_LIMIT = { limit: 300, windowSeconds: 60 };
export const STATUS_REPLY_RATE_LIMIT = { limit: 30, windowSeconds: 60 };

const SNIPPET_LENGTH = 100;

function toId(id: string | Types.ObjectId): Types.ObjectId {
  return typeof id === "string" ? new Types.ObjectId(id) : id;
}

function liveFilter(now = new Date()) {
  return { expiresAt: { $gt: now } };
}

type LeanStatus = Pick<
  IStatus,
  "_id" | "authorId" | "type" | "text" | "media" | "backgroundColor" | "privacy" | "customAudienceIds" | "viewCount" | "song" | "expiresAt" | "createdAt"
>;

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

export interface StatusItemView {
  statusId: string;
  type: "text" | "image" | "video";
  text: string | null;
  backgroundColor: string | null;
  media: { url: string; width: number | null; height: number | null; durationSeconds: number | null } | null;
  createdAt: string;
  expiresAt: string;
  /** Phase C-3: the song and how it plays, or null for the original sound. */
  song: PostSongView | null;
  /** Viewer's own statuses only. */
  audience?: StatusAudience;
  viewCount?: number;
  /** Others' statuses only. */
  viewed?: boolean;
}

export interface StatusAuthorView {
  userId: string;
  name: string;
  username: string;
  avatarUrl: string | null;
}

export interface StatusGroupView {
  author: StatusAuthorView;
  /** Oldest first — the order the viewer plays them in. */
  statuses: StatusItemView[];
  latestAt: string;
  allViewed: boolean;
  /** Whether the viewer may reply (canMessage). */
  canReply: boolean;
}

export interface StatusFeed {
  mine: StatusItemView[];
  /** People with at least one status you haven't opened, newest first. */
  recent: StatusGroupView[];
  /** People whose statuses you've all opened, newest first. */
  viewed: StatusGroupView[];
}

function toItem(status: LeanStatus, song: PostSongView | null = null): StatusItemView {
  return {
    statusId: status._id.toString(),
    type: status.type,
    text: status.text ?? null,
    backgroundColor: status.type === "text" ? status.backgroundColor ?? STATUS_BACKGROUNDS[0] : null,
    media: status.media
      ? {
          url: status.media.url,
          width: status.media.width ?? null,
          height: status.media.height ?? null,
          durationSeconds: status.media.durationSeconds ?? null,
        }
      : null,
    createdAt: status.createdAt.toISOString(),
    expiresAt: status.expiresAt.toISOString(),
    song,
  };
}

// ---------------------------------------------------------------------------
// Create / delete
// ---------------------------------------------------------------------------

export interface CreateStatusInput {
  type: "text" | "image" | "video";
  /** Text status: the text. Photo/video: an optional caption. */
  text?: string;
  backgroundColor?: string;
  media?: UploadedAssetRef;
  /** Defaults from the user's privacy.whoCanSeeStatus (see defaultAudienceFor). */
  audience?: StatusAudience;
  /** "custom": the selected friends. */
  audienceIds?: string[];
  /** Phase C-3: photo and video statuses only. */
  song?: SongChoice;
}

export type CreateStatusResult =
  | { ok: true; status: StatusItemView }
  | { ok: false; reason: "rate_limited"; resetAt: Date }
  | { ok: false; reason: "invalid_attachment"; attachmentReason: MediaRejectionReason }
  | {
      ok: false;
      reason: "limit_reached" | "empty_text" | "invalid_background" | "missing_media" | "empty_audience" | "song_not_allowed" | "song_unavailable" | "invalid_song_clip";
    };

/**
 * The user's existing "who can see my status" setting is the default:
 * "friends" → friends; "everyone" → followers (the widest audience a
 * status supports); "contacts" and "custom" (no saved list) → friends.
 */
export function defaultAudienceFor(setting: string | undefined): StatusAudience {
  return setting === "everyone" ? "followers" : "friends";
}

export async function createStatus(authorId: string | Types.ObjectId, input: CreateStatusInput): Promise<CreateStatusResult> {
  await connectToDatabase();
  const author = toId(authorId);

  const limit = await rateLimiter.consume(`status-create:${author}`, STATUS_CREATE_RATE_LIMIT.limit, STATUS_CREATE_RATE_LIMIT.windowSeconds);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", resetAt: limit.resetAt };

  if ((await Status.countDocuments({ authorId: author, ...liveFilter() })) >= MAX_ACTIVE_STATUSES) {
    return { ok: false, reason: "limit_reached" };
  }

  // Phase C-3: a song on a photo or video status.
  let song: ISongChoice | undefined;
  if (input.song) {
    if (input.type === "text") return { ok: false, reason: "song_not_allowed" };
    const checked = await checkSongChoice(input.song);
    if (!checked.ok) return { ok: false, reason: checked.reason };
    song = checked.choice;
  }

  const text = input.text?.trim() || undefined;
  let media: IStatus["media"];
  let backgroundColor: string | undefined;
  if (input.type === "text") {
    if (!text) return { ok: false, reason: "empty_text" };
    backgroundColor = input.backgroundColor ?? STATUS_BACKGROUNDS[0];
    if (!(STATUS_BACKGROUNDS as readonly string[]).includes(backgroundColor)) return { ok: false, reason: "invalid_background" };
  } else {
    if (!input.media) return { ok: false, reason: "missing_media" };
    if (input.media.kind !== input.type) return { ok: false, reason: "invalid_attachment", attachmentReason: "type_mismatch" };
    const verified = await verifyUploadedAsset(input.media, { purpose: "status", targetId: author, uploaderId: author });
    if (!verified.ok) return { ok: false, reason: "invalid_attachment", attachmentReason: verified.reason };
    media = {
      url: verified.attachment.url,
      publicId: input.media.publicId,
      resourceType: input.type === "video" ? "video" : "image",
      ...(verified.attachment.width ? { width: verified.attachment.width } : {}),
      ...(verified.attachment.height ? { height: verified.attachment.height } : {}),
      ...(verified.attachment.durationSeconds ? { durationSeconds: verified.attachment.durationSeconds } : {}),
      ...(verified.attachment.sizeBytes ? { sizeBytes: verified.attachment.sizeBytes } : {}),
    };
  }

  let audience = input.audience;
  if (!audience) {
    const user = await User.findById(author).select("privacy.whoCanSeeStatus").lean();
    audience = defaultAudienceFor(user?.privacy?.whoCanSeeStatus);
  }
  let customAudienceIds: Types.ObjectId[] | undefined;
  if (audience === "custom") {
    // Only current friends can be selected (it's re-checked when they look, too).
    const candidates = Array.from(new Set(input.audienceIds ?? []))
      .filter((id) => Types.ObjectId.isValid(id))
      .slice(0, MAX_STATUS_AUDIENCE)
      .map((id) => new Types.ObjectId(id));
    const states = await getRelationshipStates(author, candidates);
    customAudienceIds = candidates.filter((id) => states.get(id.toString())?.isFriend);
    if (customAudienceIds.length === 0) return { ok: false, reason: "empty_audience" };
  }

  const now = new Date();
  const created = await Status.create({
    authorId: author,
    type: input.type,
    ...(text ? { text } : {}),
    ...(media ? { media } : {}),
    ...(backgroundColor ? { backgroundColor } : {}),
    privacy: audience,
    ...(customAudienceIds ? { customAudienceIds } : {}),
    ...(song ? { song } : {}),
    expiresAt: new Date(now.getTime() + STATUS_LIFETIME_HOURS * 60 * 60 * 1000),
  });
  await countSongUse(song?.songId, 1);
  const lean = created.toObject() as unknown as LeanStatus;
  const [songView] = await songsForChoices([lean.song]);
  return { ok: true, status: { ...toItem(lean, songView ?? null), audience, viewCount: 0 } };
}

/** The author can delete a status at any time; its views go with it and its media is removed from Cloudinary. */
export async function deleteStatus(statusId: string, userId: string | Types.ObjectId): Promise<{ ok: true } | { ok: false; reason: "not_found" }> {
  await connectToDatabase();
  if (!Types.ObjectId.isValid(statusId)) return { ok: false, reason: "not_found" };
  // Ownership first, then the delete by _id alone: of several simultaneous deletes, only one gets the
  // document — and only that one runs the cleanup below.
  const owned = await Status.findOne({ _id: new Types.ObjectId(statusId), authorId: toId(userId) }).select("_id").lean();
  if (!owned) return { ok: false, reason: "not_found" };
  const deleted = await Status.findOneAndDelete({ _id: owned._id }).lean<LeanStatus>();
  if (!deleted) return { ok: false, reason: "not_found" };
  await StatusView.deleteMany({ statusId: deleted._id });
  await countSongUse(deleted.song?.songId, -1);
  if (deleted.media) destroyResource(deleted.media.publicId, deleted.media.resourceType).catch(() => {});
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** A live status the viewer may see (author included), or null — the single read check. */
async function loadViewable(statusId: string, viewer: Types.ObjectId): Promise<{ status: LeanStatus; state: RelationshipState } | null> {
  if (!Types.ObjectId.isValid(statusId)) return null;
  const status = await Status.findOne({ _id: new Types.ObjectId(statusId), ...liveFilter() }).lean<LeanStatus>();
  if (!status) return null;
  const state = await getRelationshipState(viewer, status.authorId);
  return resolveCanViewStatus(state, status, viewer).allowed ? { status, state } : null;
}

/**
 * The Status page: your own live statuses, then other people's grouped by
 * person — those with something you haven't opened first, then the rest,
 * each newest first. Candidates are people you follow (every audience needs
 * at least that); each status is then checked against its own audience.
 */
export async function getStatusFeed(userId: string | Types.ObjectId): Promise<StatusFeed> {
  await connectToDatabase();
  const viewer = toId(userId);
  const now = new Date();

  const [mine, following] = await Promise.all([
    Status.find({ authorId: viewer, ...liveFilter(now) }).sort({ createdAt: 1, _id: 1 }).lean<LeanStatus[]>(),
    Follow.find({ followerId: viewer }).select("followingId").lean(),
  ]);
  const authorIds = following.map((f) => f.followingId as Types.ObjectId);

  const others = authorIds.length
    ? await Status.find({ authorId: { $in: authorIds }, ...liveFilter(now) }).sort({ createdAt: 1, _id: 1 }).lean<LeanStatus[]>()
    : [];
  const states = await getRelationshipStates(viewer, Array.from(new Set(others.map((s) => s.authorId.toString()))).map((id) => new Types.ObjectId(id)));
  const visible = others.filter((s) => {
    const state = states.get(s.authorId.toString());
    return state && resolveCanViewStatus(state, s, viewer).allowed;
  });

  const [seen, authors] = await Promise.all([
    visible.length
      ? StatusView.find({ viewerId: viewer, statusId: { $in: visible.map((s) => s._id) } }).select("statusId").lean()
      : Promise.resolve([]),
    User.find({ _id: { $in: Array.from(new Set(visible.map((s) => s.authorId.toString()))) } })
      .select("name username avatarUrl privacy.whoCanMessage")
      .lean(),
  ]);
  const seenIds = new Set(seen.map((v) => v.statusId.toString()));
  // Phase C-3: songs for every status shown, in one lookup.
  const songList = await songsForChoices([...visible, ...mine].map((s) => s.song));
  const songOf = new Map([...visible, ...mine].map((s, i) => [s._id.toString(), songList[i] ?? null]));
  const authorById = new Map(authors.map((a) => [a._id.toString(), a]));

  const groups = new Map<string, StatusGroupView>();
  for (const status of visible) {
    const key = status.authorId.toString();
    const author = authorById.get(key);
    if (!author) continue;
    let group = groups.get(key);
    if (!group) {
      group = {
        author: { userId: key, name: author.name, username: author.username, avatarUrl: author.avatarUrl ?? null },
        statuses: [],
        latestAt: status.createdAt.toISOString(),
        allViewed: true,
        canReply: resolveCanMessage(states.get(key)!, author.privacy?.whoCanMessage ?? "friends").allowed,
      };
      groups.set(key, group);
    }
    const viewed = seenIds.has(status._id.toString());
    group.statuses.push({ ...toItem(status, songOf.get(status._id.toString()) ?? null), viewed });
    group.latestAt = status.createdAt.toISOString();
    if (!viewed) group.allViewed = false;
  }

  const byLatest = (a: StatusGroupView, b: StatusGroupView) => (a.latestAt < b.latestAt ? 1 : a.latestAt > b.latestAt ? -1 : 0);
  const all = [...groups.values()];
  return {
    mine: mine.map((s) => ({ ...toItem(s, songOf.get(s._id.toString()) ?? null), audience: s.privacy, viewCount: s.viewCount })),
    recent: all.filter((g) => !g.allViewed).sort(byLatest),
    viewed: all.filter((g) => g.allViewed).sort(byLatest),
  };
}

/** For the nav indicator: how many people have statuses you haven't opened. */
export async function countUnseenStatusAuthors(userId: string | Types.ObjectId): Promise<number> {
  return (await getStatusFeed(userId)).recent.length;
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

export type RecordViewResult = { ok: true } | { ok: false; reason: "not_found" } | { ok: false; reason: "rate_limited"; resetAt: Date };

/** Opening a status: one view per viewer. Your own don't count. */
export async function recordStatusView(statusId: string, userId: string | Types.ObjectId): Promise<RecordViewResult> {
  await connectToDatabase();
  const viewer = toId(userId);
  const limit = await rateLimiter.consume(`status-view:${viewer}`, STATUS_VIEW_RATE_LIMIT.limit, STATUS_VIEW_RATE_LIMIT.windowSeconds);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", resetAt: limit.resetAt };

  const found = await loadViewable(statusId, viewer);
  if (!found) return { ok: false, reason: "not_found" };
  if (found.status.authorId.equals(viewer)) return { ok: true };

  const result = await StatusView.updateOne(
    { statusId: found.status._id, viewerId: viewer },
    { $setOnInsert: { statusId: found.status._id, viewerId: viewer, viewedAt: new Date() } },
    { upsert: true }
  ).catch((err: { code?: number }) => {
    if (err.code === 11000) return { upsertedCount: 0 }; // a concurrent first view won
    throw err;
  });
  if (result.upsertedCount > 0) await Status.updateOne({ _id: found.status._id }, { $inc: { viewCount: 1 } });
  return { ok: true };
}

export interface StatusViewerView extends StatusAuthorView {
  viewedAt: string;
}

/** Who viewed your status, most recent first — the author only. People with a block either way are left out. */
export async function listStatusViewers(
  statusId: string,
  userId: string | Types.ObjectId
): Promise<{ ok: true; viewers: StatusViewerView[] } | { ok: false; reason: "not_found" }> {
  await connectToDatabase();
  const owner = toId(userId);
  if (!Types.ObjectId.isValid(statusId)) return { ok: false, reason: "not_found" };
  const status = await Status.findOne({ _id: new Types.ObjectId(statusId), authorId: owner, ...liveFilter() }).select("_id").lean();
  if (!status) return { ok: false, reason: "not_found" };

  const views = await StatusView.find({ statusId: status._id }).sort({ viewedAt: -1 }).limit(500).lean();
  const ids = views.map((v) => v.viewerId as Types.ObjectId);
  const [states, users] = await Promise.all([
    getRelationshipStates(owner, ids),
    User.find({ _id: { $in: ids } }).select("name username avatarUrl").lean(),
  ]);
  const byId = new Map(users.map((u) => [u._id.toString(), u]));
  return {
    ok: true,
    viewers: views.flatMap((v) => {
      const key = v.viewerId.toString();
      const user = byId.get(key);
      const state = states.get(key);
      if (!user || (state && (state.isBlockedByViewer || state.isBlockedByTarget))) return [];
      return [{ userId: key, name: user.name, username: user.username, avatarUrl: user.avatarUrl ?? null, viewedAt: v.viewedAt.toISOString() }];
    }),
  };
}

// ---------------------------------------------------------------------------
// Replies
// ---------------------------------------------------------------------------

export type ReplyToStatusResult =
  | { ok: true; chatId: string; message: MessageView }
  | { ok: false; reason: "not_found" | "self" | "empty_text" | string }
  | { ok: false; reason: "rate_limited"; resetAt: Date };

/**
 * Sends the author a private message quoting the status — only for someone
 * who can see the status AND may message the author (canMessage).
 */
export async function replyToStatus(statusId: string, userId: string | Types.ObjectId, text: string): Promise<ReplyToStatusResult> {
  await connectToDatabase();
  const viewer = toId(userId);
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, reason: "empty_text" };

  const limit = await rateLimiter.consume(`status-reply:${viewer}`, STATUS_REPLY_RATE_LIMIT.limit, STATUS_REPLY_RATE_LIMIT.windowSeconds);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", resetAt: limit.resetAt };

  const found = await loadViewable(statusId, viewer);
  if (!found) return { ok: false, reason: "not_found" };
  const author = found.status.authorId;
  if (author.equals(viewer)) return { ok: false, reason: "self" };

  const permission = await canMessage(viewer, author);
  if (!permission.allowed) return { ok: false, reason: permission.reason ?? "blocked" };
  const chatResult = await findOrCreateChat(viewer, author);
  if (!chatResult.ok) return { ok: false, reason: chatResult.reason };
  const chat = await getChatIfParticipant(chatResult.chatId, viewer);
  if (!chat) return { ok: false, reason: "not_found" };

  const snippet = found.status.text ? found.status.text.slice(0, SNIPPET_LENGTH) : undefined;
  const message = await createChatMessage(chat, viewer, author, {
    type: "text",
    text: trimmed,
    attachments: [],
    statusReply: { statusId: found.status._id, kind: found.status.type, ...(snippet ? { snippet } : {}) },
  });
  return { ok: true, chatId: chatResult.chatId, message };
}
