import { ipfsView, onPostGone, PENDING_IPFS, schedulePostPin, type PostIpfsView } from "@/server/services/ipfs/ipfs.service";
import { realmSeparatedFrom } from "@/server/demo/realm";
import { paidViewsFor, type PaidPostView } from "@/server/beryva/creator/post-views";
import { Types, type FilterQuery } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import {
  Community,
  CommunityBookmark,
  CommunityMember,
  CommunityPost,
  CommunityPostLike,
  type ICommunityPost,
} from "@/models/Community";
import { Report } from "@/models/Misc";
import { User } from "@/models/User";
import { rateLimiter } from "@/server/lib/rate-limit";
import {
  encodeCursor,
  decodeCursor,
  cursorFilter,
} from "@/server/lib/cursor-pagination";
import { verifyUploadedAsset } from "@/server/services/media.service";
import { destroyResource } from "@/server/services/media/cloudinary";
import {
  createNotification,
  createNotifications,
  removeCommunityPostNotification,
  removeCommunityReportNotifications,
  removeNotificationsForCommunityPosts,
} from "@/server/services/notification.service";
import {
  bannedByCommunity,
  blockedIdsFor,
  canRead,
  isActive,
  isModerator,
  loadCommunity,
  toId,
  type CommunityLean,
  type MembershipLean,
} from "@/server/services/community-permission.service";
import {
  COMMUNITY_POST_MAX_LENGTH,
  COMMUNITY_POST_MAX_PHOTOS,
  extractMentions,
} from "@/lib/community-config";
import type { ReportReason } from "@/lib/channel-config";
import type { MediaRejectionReason, UploadedAssetRef } from "@/types/media";

/**
 * Phase C-2: community posts. A post, a reply (a post with a parent) and a
 * repost (a pointer to another post) are all CommunityPost rows.
 *
 * Hidden everywhere: posts by people with a block against the viewer
 * (either way), posts by people banned from that community, deleted or
 * removed posts (a thread keeps a placeholder only where replies hang off
 * them), and anything in a community the viewer can't read.
 */

export const COMMUNITY_POST_RATE_LIMIT = { limit: 20, windowSeconds: 60 * 60 };
export const COMMUNITY_REPLY_RATE_LIMIT = { limit: 60, windowSeconds: 60 * 60 };
export const COMMUNITY_LIKE_RATE_LIMIT = { limit: 120, windowSeconds: 60 };
export const COMMUNITY_REPOST_RATE_LIMIT = { limit: 30, windowSeconds: 60 };
export const COMMUNITY_BOOKMARK_RATE_LIMIT = { limit: 120, windowSeconds: 60 };
export const COMMUNITY_REPORT_RATE_LIMIT = {
  limit: 20,
  windowSeconds: 60 * 60,
};

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const THREAD_LIMIT = 500;

type LeanPost = Pick<
  ICommunityPost,
  | "_id"
  | "communityId"
  | "authorId"
  | "kind"
  | "text"
  | "mediaKind"
  | "media"
  | "parentId"
  | "ancestors"
  | "repostOfId"
  | "mentions"
  | "replyCount"
  | "likeCount"
  | "repostCount"
  | "deletedAt"
  | "deletedBy"
  | "createdAt"
  | "ipfs"
  | "paidPostId"
>;

function clamp(limit?: number) {
  return Math.min(Math.max(limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
}

async function limited(
  key: string,
  rule: { limit: number; windowSeconds: number },
) {
  const r = await rateLimiter.consume(key, rule.limit, rule.windowSeconds);
  return r.allowed ? null : r.resetAt;
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

export interface CommunityPostView {
  postId: string;
  /** The feed entry's own id: the repost row for a repost, else the post id. */
  entryId: string;
  community: {
    communityId: string;
    slug: string;
    name: string;
    avatarUrl: string | null;
  };
  author: {
    userId: string;
    name: string;
    username: string;
    avatarUrl: string | null;
  };
  text: string | null;
  media: {
    kind: "photos" | "video";
    items: { url: string; width: number | null; height: number | null }[];
  } | null;
  mentions: { userId: string; username: string }[];
  createdAt: string;
  replyCount: number;
  likeCount: number;
  repostCount: number;
  likedByMe: boolean;
  repostedByMe: boolean;
  bookmarkedByMe: boolean;
  isMine: boolean;
  /** Someone else's post in a community I moderate. */
  canModerate: boolean;
  canInteract: boolean;
  isPinned: boolean;
  parentId: string | null;
  replyingTo: { username: string } | null;
  /** Deleted or removed: shown only as a placeholder in a thread. */
  deleted: "author" | "moderator" | null;
  /** Feed entries for a repost: who reposted it, and when. */
  repostedBy: { name: string; username: string } | null;
  depth: number;
  /** Phase W-2: "Stored on IPFS" (CIDs and gateway links). */
  ipfs: PostIpfsView | null;
  /** Phase W-2: a paid post. While it's locked, media holds only the blurred preview. */
  paid: PaidPostView | null;
}

interface ViewContext {
  viewer: Types.ObjectId;
  /** Memberships of the viewer, by community id. */
  memberships: Map<string, MembershipLean>;
  communities: Map<string, CommunityLean>;
}

async function contextFor(
  viewer: Types.ObjectId,
  communityIds: Types.ObjectId[],
): Promise<ViewContext> {
  const unique = Array.from(
    new Map(communityIds.map((id) => [id.toString(), id])).values(),
  );
  const [communities, memberships] = await Promise.all([
    Community.find({ _id: { $in: unique } }).lean<CommunityLean[]>(),
    CommunityMember.find({ userId: viewer, communityId: { $in: unique } })
      .select("communityId userId role status mutedAt createdAt")
      .lean<MembershipLean[]>(),
  ]);
  return {
    viewer,
    communities: new Map(communities.map((c) => [c._id.toString(), c])),
    memberships: new Map(memberships.map((m) => [m.communityId.toString(), m])),
  };
}

/** Views for posts (originals). Reposts are resolved before this: `repostedBy` comes per entry. */
async function toViews(
  posts: LeanPost[],
  ctx: ViewContext,
  extra: Map<
    string,
    {
      entryId?: string;
      repostedBy?: { name: string; username: string } | null;
      depth?: number;
    }
  > = new Map(),
): Promise<CommunityPostView[]> {
  if (posts.length === 0) return [];
  const ids = posts.map((p) => p._id);
  const parentIds = posts
    .map((p) => p.parentId)
    .filter((id): id is Types.ObjectId => Boolean(id));
  const parents = parentIds.length
    ? await CommunityPost.find({ _id: { $in: parentIds } })
        .select("authorId")
        .lean()
    : [];
  const authorIds = [
    ...posts.map((p) => p.authorId),
    ...parents.map((p) => p.authorId),
  ];
  const [users, likes, reposts, bookmarks, paid] = await Promise.all([
    User.find({ _id: { $in: authorIds } })
      .select("name username avatarUrl")
      .lean(),
    CommunityPostLike.find({ userId: ctx.viewer, postId: { $in: ids } })
      .select("postId")
      .lean(),
    CommunityPost.find({
      kind: "repost",
      authorId: ctx.viewer,
      repostOfId: { $in: ids },
    })
      .select("repostOfId")
      .lean(),
    CommunityBookmark.find({ userId: ctx.viewer, postId: { $in: ids } })
      .select("postId")
      .lean(),
    paidViewsFor(
      ctx.viewer,
      posts.map((p) => p.paidPostId),
    ),
  ]);
  const userBy = new Map(users.map((u) => [u._id.toString(), u]));
  const parentAuthor = new Map(
    parents.map((p) => [p._id.toString(), p.authorId.toString()]),
  );
  const liked = new Set(likes.map((l) => l.postId.toString()));
  const reposted = new Set(reposts.map((r) => r.repostOfId!.toString()));
  const marked = new Set(bookmarks.map((b) => b.postId.toString()));

  return posts.map((p) => {
    const key = p._id.toString();
    const community = ctx.communities.get(p.communityId.toString())!;
    const membership = ctx.memberships.get(p.communityId.toString()) ?? null;
    const author = userBy.get(p.authorId.toString());
    const parentAuthorId = p.parentId
      ? parentAuthor.get(p.parentId.toString())
      : undefined;
    const replyingTo = parentAuthorId ? userBy.get(parentAuthorId) : undefined;
    const deleted = p.deletedAt ? (p.deletedBy ?? "author") : null;
    const e = extra.get(key) ?? {};
    const paidView =
      !deleted && p.paidPostId
        ? (paid.get(p.paidPostId.toString()) ?? null)
        : null;
    // Phase W-2: locked, only the blurred preview; unlocked, the gated links.
    const items = paidView
      ? paidView.unlocked
        ? p.media.map((m, i) => ({
            url: paidView.mediaUrls[i] ?? "",
            width: m.width ?? null,
            height: m.height ?? null,
          }))
        : [
            {
              url: paidView.previewUrl ?? "",
              width: p.media[0]?.width ?? null,
              height: p.media[0]?.height ?? null,
            },
          ]
      : p.media.map((m) => ({
          url: m.url,
          width: m.width ?? null,
          height: m.height ?? null,
        }));
    return {
      postId: key,
      entryId: e.entryId ?? key,
      community: {
        communityId: community._id.toString(),
        slug: community.slug,
        name: community.name,
        avatarUrl: community.avatar?.url ?? null,
      },
      author: author
        ? {
            userId: author._id.toString(),
            name: author.name,
            username: author.username,
            avatarUrl: author.avatarUrl ?? null,
          }
        : {
            userId: p.authorId.toString(),
            name: "Former member",
            username: "",
            avatarUrl: null,
          },
      text: deleted ? null : (p.text ?? null),
      media:
        !deleted && p.mediaKind && p.media.length
          ? {
              kind:
                paidView && !paidView.unlocked
                  ? ("photos" as const)
                  : p.mediaKind,
              items,
            }
          : null,
      mentions: deleted
        ? []
        : (p.mentions ?? []).map((m) => ({
            userId: m.userId.toString(),
            username: m.username,
          })),
      createdAt: p.createdAt.toISOString(),
      replyCount: p.replyCount,
      likeCount: deleted ? 0 : p.likeCount,
      repostCount: deleted ? 0 : p.repostCount,
      likedByMe: liked.has(key),
      repostedByMe: reposted.has(key),
      bookmarkedByMe: marked.has(key),
      isMine: p.authorId.equals(ctx.viewer),
      canModerate: isModerator(membership) && !p.authorId.equals(ctx.viewer),
      canInteract: isActive(membership) && !deleted,
      isPinned: Boolean(community.pinnedPostId?.equals(p._id)),
      parentId: p.parentId?.toString() ?? null,
      replyingTo: replyingTo ? { username: replyingTo.username } : null,
      deleted,
      repostedBy: e.repostedBy ?? null,
      depth: e.depth ?? 0,
      ipfs: deleted ? null : ipfsView(p.ipfs),
      paid: paidView,
    };
  });
}

/** People whose posts this viewer never sees in this community: blocks both ways and the community's bans. */
async function hiddenAuthors(
  viewer: Types.ObjectId,
  communityIds: Types.ObjectId[],
) {
  const [blocked, banned] = await Promise.all([
    blockedIdsFor(viewer),
    bannedByCommunity(communityIds),
  ]);
  return (post: Pick<LeanPost, "authorId" | "communityId">) =>
    blocked.some((b) => b.equals(post.authorId)) ||
    (banned.get(post.communityId.toString()) ?? []).some((b) =>
      b.equals(post.authorId),
    );
}

/** A post the viewer may see (readable community, author not hidden), or null. Deleted posts come back as rows; callers decide. */
async function loadVisiblePost(postId: string, viewer: Types.ObjectId) {
  if (!Types.ObjectId.isValid(postId)) return null;
  let post = await CommunityPost.findById(postId).lean<LeanPost>();
  if (post?.kind === "repost" && post.repostOfId)
    post = await CommunityPost.findById(post.repostOfId).lean<LeanPost>();
  if (!post) return null;
  const access = await loadCommunity(post.communityId, viewer);
  if (!access || !canRead(access.community, access.membership)) return null;
  const hidden = await hiddenAuthors(viewer, [post.communityId]);
  if (hidden(post)) return null;
  return { post, access, hidden };
}

// ---------------------------------------------------------------------------
// Posting
// ---------------------------------------------------------------------------

export interface PostInput {
  text?: string;
  /** Up to 4 photos, or 1 video (purpose community_post_media). */
  media?: UploadedAssetRef[];
  /** A reply: the post replied to. */
  parentId?: string;
}

export type CreatePostResult =
  | { ok: true; post: CommunityPostView }
  | {
      ok: false;
      reason:
        | "not_found"
        | "not_member"
        | "empty"
        | "too_long"
        | "invalid_parent";
    }
  | { ok: false; reason: "rate_limited"; resetAt: Date }
  | {
      ok: false;
      reason: "invalid_attachment";
      attachmentReason: MediaRejectionReason;
    };

export async function createPost(
  communityId: string,
  userId: string | Types.ObjectId,
  input: PostInput,
): Promise<CreatePostResult> {
  const author = toId(userId);
  const access = await loadCommunity(communityId, author);
  if (!access || !canRead(access.community, access.membership))
    return { ok: false, reason: "not_found" };
  if (!isActive(access.membership)) return { ok: false, reason: "not_member" };
  const community = access.community;

  const text = input.text?.trim() ?? "";
  const refs = input.media ?? [];
  if (!text && refs.length === 0) return { ok: false, reason: "empty" };
  if (text.length > COMMUNITY_POST_MAX_LENGTH)
    return { ok: false, reason: "too_long" };

  let parent: LeanPost | null = null;
  if (input.parentId) {
    if (!Types.ObjectId.isValid(input.parentId))
      return { ok: false, reason: "invalid_parent" };
    parent = await CommunityPost.findById(input.parentId).lean<LeanPost>();
    if (
      !parent ||
      parent.kind !== "post" ||
      parent.deletedAt ||
      !parent.communityId.equals(community._id)
    )
      return { ok: false, reason: "invalid_parent" };
    const hidden = await hiddenAuthors(author, [community._id]);
    if (hidden(parent)) return { ok: false, reason: "invalid_parent" };
  }

  const resetAt = parent
    ? await limited(`community-reply:${author}`, COMMUNITY_REPLY_RATE_LIMIT)
    : await limited(`community-post:${author}`, COMMUNITY_POST_RATE_LIMIT);
  if (resetAt) return { ok: false, reason: "rate_limited", resetAt };

  // Media: up to 4 photos or exactly 1 video, each verified on Cloudinary in this member's folder for this community.
  let mediaKind: "photos" | "video" | undefined;
  const media: {
    url: string;
    publicId: string;
    width?: number;
    height?: number;
    durationSeconds?: number;
  }[] = [];
  if (refs.length) {
    const kinds = new Set(refs.map((r) => r.kind));
    if (kinds.size !== 1 || !(kinds.has("image") || kinds.has("video")))
      return {
        ok: false,
        reason: "invalid_attachment",
        attachmentReason: "mixed_kinds",
      };
    mediaKind = kinds.has("video") ? "video" : "photos";
    if (
      (mediaKind === "video" && refs.length > 1) ||
      refs.length > COMMUNITY_POST_MAX_PHOTOS
    ) {
      return {
        ok: false,
        reason: "invalid_attachment",
        attachmentReason: "too_many_attachments",
      };
    }
    if (new Set(refs.map((r) => r.publicId)).size !== refs.length)
      return {
        ok: false,
        reason: "invalid_attachment",
        attachmentReason: "invalid_context",
      };
    const results = await Promise.all(
      refs.map((r) =>
        verifyUploadedAsset(r, {
          purpose: "community_post_media",
          targetId: community._id,
          uploaderId: author,
        }),
      ),
    );
    for (const [i, r] of results.entries()) {
      if (!r.ok)
        return {
          ok: false,
          reason: "invalid_attachment",
          attachmentReason: r.reason,
        };
      media.push({
        url: r.attachment.url,
        publicId: refs[i]!.publicId,
        ...(r.attachment.width ? { width: r.attachment.width } : {}),
        ...(r.attachment.height ? { height: r.attachment.height } : {}),
        ...(r.attachment.durationSeconds
          ? { durationSeconds: r.attachment.durationSeconds }
          : {}),
      });
    }
  }

  // @mentions: people who exist and can read this community.
  const usernames = extractMentions(text);
  const found = usernames.length
    ? await User.find({ username: { $in: usernames } })
        .select("_id username")
        .lean()
    : [];
  // Phase DEMO: a name from the other side of demo mode stays plain text.
  const separated = await realmSeparatedFrom(
    author,
    found.map((m) => m._id),
  );
  const mentioned = found.filter((m) => !separated.has(m._id.toString()));
  let readers = mentioned;
  if (community.joinType === "request" && mentioned.length) {
    const members = await CommunityMember.find({
      communityId: community._id,
      status: "active",
      userId: { $in: mentioned.map((m) => m._id) },
    })
      .select("userId")
      .lean();
    readers = mentioned.filter((m) =>
      members.some((x) => x.userId.equals(m._id)),
    );
  }
  const bannedHere =
    (await bannedByCommunity([community._id])).get(community._id.toString()) ??
    [];
  readers = readers.filter((m) => !bannedHere.some((b) => b.equals(m._id)));

  const created = await CommunityPost.create({
    communityId: community._id,
    authorId: author,
    kind: "post",
    ...(text ? { text } : {}),
    ...(mediaKind ? { mediaKind } : {}),
    media,
    ...(parent
      ? { parentId: parent._id, ancestors: [...parent.ancestors, parent._id] }
      : {}),
    mentions: mentioned.map((m) => ({ userId: m._id, username: m.username })),
    ipfs: PENDING_IPFS,
  });
  schedulePostPin("community_post", created._id);

  if (parent) {
    await CommunityPost.updateOne(
      { _id: parent._id },
      { $inc: { replyCount: 1 } },
    );
    if (!parent.authorId.equals(author)) {
      await createNotification({
        recipientId: parent.authorId,
        actorId: author,
        type: "community_reply",
        communityId: community._id,
        communityPostId: created._id,
      });
    }
  } else {
    await Community.updateOne(
      { _id: community._id },
      { $inc: { postCount: 1 } },
    );
  }
  const mentionTargets = readers
    .map((m) => m._id)
    .filter(
      (id) => !id.equals(author) && !(parent && parent.authorId.equals(id)),
    );
  if (mentionTargets.length) {
    await createNotifications(mentionTargets, {
      actorId: author,
      type: "community_mention",
      communityId: community._id,
      communityPostId: created._id,
    });
  }

  const ctx = await contextFor(author, [community._id]);
  const [view] = await toViews(
    [created.toObject() as unknown as LeanPost],
    ctx,
  );
  return { ok: true, post: view! };
}

// ---------------------------------------------------------------------------
// Reading: a post and its thread, feeds, bookmarks
// ---------------------------------------------------------------------------

export interface PostThread {
  /** Everything above the post, root first (placeholders where removed). */
  ancestors: CommunityPostView[];
  post: CommunityPostView;
  /** Everything under it, in thread order, each with its depth below the post. */
  replies: CommunityPostView[];
}

export async function getPostThread(
  postId: string,
  userId: string | Types.ObjectId,
): Promise<
  { ok: true; thread: PostThread } | { ok: false; reason: "not_found" }
> {
  await connectToDatabase();
  const viewer = toId(userId);
  const found = await loadVisiblePost(postId, viewer);
  if (!found) return { ok: false, reason: "not_found" };
  const { post, hidden } = found;

  const [ancestorRows, descendantRows] = await Promise.all([
    post.ancestors.length
      ? CommunityPost.find({ _id: { $in: post.ancestors } }).lean<LeanPost[]>()
      : Promise.resolve([] as LeanPost[]),
    CommunityPost.find({ ancestors: post._id, kind: "post" })
      .sort({ createdAt: 1, _id: 1 })
      .limit(THREAD_LIMIT)
      .lean<LeanPost[]>(),
  ]);

  // A reply is shown when it's live and its author isn't hidden. A deleted or hidden one stays as a
  // placeholder only if something shown hangs below it; otherwise it's dropped.
  const shown = (p: LeanPost) => !p.deletedAt && !hidden(p);
  const keep = new Set<string>();
  for (const p of descendantRows) {
    if (!shown(p)) continue;
    keep.add(p._id.toString());
    for (const a of p.ancestors) keep.add(a.toString());
  }
  const replies = descendantRows.filter((p) => keep.has(p._id.toString()));

  // Thread order: depth-first, each level oldest first.
  const children = new Map<string, LeanPost[]>();
  for (const r of replies)
    children.set(r.parentId!.toString(), [
      ...(children.get(r.parentId!.toString()) ?? []),
      r,
    ]);
  const ordered: { post: LeanPost; depth: number }[] = [];
  const walk = (id: string, depth: number) => {
    for (const child of children.get(id) ?? []) {
      ordered.push({ post: child, depth });
      walk(child._id.toString(), depth + 1);
    }
  };
  walk(post._id.toString(), 1);

  const ancestors = post.ancestors
    .map((id) => ancestorRows.find((a) => a._id.equals(id)))
    .filter((a): a is LeanPost => Boolean(a));
  const ctx = await contextFor(viewer, [post.communityId]);
  const extra = new Map(
    ordered.map(({ post: p, depth }) => [p._id.toString(), { depth }]),
  );
  const [ancestorViews, [postView], replyViews] = await Promise.all([
    toViews(ancestors, ctx),
    toViews([post], ctx),
    toViews(
      ordered.map((o) => o.post),
      ctx,
      extra,
    ),
  ]);
  // A hidden author's post in a thread shows as a placeholder, never its content.
  const mask = (v: CommunityPostView, row: LeanPost): CommunityPostView =>
    hidden(row)
      ? {
          ...v,
          text: null,
          media: null,
          mentions: [],
          deleted: "moderator",
          canInteract: false,
          author: { userId: "", name: "Hidden", username: "", avatarUrl: null },
        }
      : v;
  return {
    ok: true,
    thread: {
      ancestors: ancestorViews.map((v, i) => mask(v, ancestors[i]!)),
      post: postView!,
      replies: replyViews.map((v, i) => mask(v, ordered[i]!.post)),
    },
  };
}

export interface CommunityPostPage {
  items: CommunityPostView[];
  nextCursor: string | null;
}

/** Turns feed rows (posts and reposts) into views, dropping what this viewer can't see. */
async function feedViews(
  rows: LeanPost[],
  viewer: Types.ObjectId,
  opts: { pinned?: LeanPost | null } = {},
): Promise<CommunityPostView[]> {
  const originalIds = rows
    .filter((r) => r.kind === "repost" && r.repostOfId)
    .map((r) => r.repostOfId!);
  const originals = originalIds.length
    ? await CommunityPost.find({ _id: { $in: originalIds } }).lean<LeanPost[]>()
    : [];
  const originalBy = new Map(originals.map((o) => [o._id.toString(), o]));
  const reposterIds = rows
    .filter((r) => r.kind === "repost")
    .map((r) => r.authorId);
  const reposters = reposterIds.length
    ? await User.find({ _id: { $in: reposterIds } })
        .select("name username")
        .lean()
    : [];
  const reposterBy = new Map(reposters.map((u) => [u._id.toString(), u]));

  const communityIds = [
    ...rows.map((r) => r.communityId),
    ...(opts.pinned ? [opts.pinned.communityId] : []),
  ];
  const hidden = await hiddenAuthors(viewer, communityIds);

  const entries: {
    post: LeanPost;
    entryId: string;
    repostedBy: { name: string; username: string } | null;
  }[] = [];
  if (opts.pinned && !opts.pinned.deletedAt && !hidden(opts.pinned))
    entries.push({
      post: opts.pinned,
      entryId: `pin-${opts.pinned._id}`,
      repostedBy: null,
    });
  for (const row of rows) {
    if (row.kind === "repost") {
      const original = row.repostOfId
        ? originalBy.get(row.repostOfId.toString())
        : undefined;
      if (!original || original.deletedAt || hidden(original) || hidden(row))
        continue;
      const by = reposterBy.get(row.authorId.toString());
      entries.push({
        post: original,
        entryId: row._id.toString(),
        repostedBy: by ? { name: by.name, username: by.username } : null,
      });
    } else if (
      !row.deletedAt &&
      !hidden(row) &&
      !(opts.pinned && opts.pinned._id.equals(row._id))
    ) {
      entries.push({
        post: row,
        entryId: row._id.toString(),
        repostedBy: null,
      });
    }
  }
  const ctx = await contextFor(viewer, communityIds);
  const views = await toViews(
    entries.map((e) => e.post),
    ctx,
  );
  return views.map((v, i) => ({
    ...v,
    entryId: entries[i]!.entryId,
    repostedBy: entries[i]!.repostedBy,
  }));
}

async function latestPage(
  filter: FilterQuery<ICommunityPost>,
  viewer: Types.ObjectId,
  cursor?: string | null,
  limit?: number,
  pinned?: LeanPost | null,
): Promise<CommunityPostPage> {
  const take = clamp(limit);
  const conditions: FilterQuery<ICommunityPost>[] = [filter];
  const decoded = cursor ? decodeCursor(cursor) : null;
  if (decoded) conditions.push(cursorFilter(decoded));
  const rows = await CommunityPost.find({ $and: conditions })
    .sort({ createdAt: -1, _id: -1 })
    .limit(take + 1)
    .lean<LeanPost[]>();
  const hasMore = rows.length > take;
  const page = hasMore ? rows.slice(0, take) : rows;
  const last = page[page.length - 1];
  return {
    items: await feedViews(page, viewer, { pinned: decoded ? null : pinned }),
    nextCursor: hasMore && last ? encodeCursor(last.createdAt, last._id) : null,
  };
}

// Top: (1 + 2 x likes + replies + 2 x reposts) / (age in hours + 2) ^ 1.5, from one snapshot (like Channels Explore).
const TOP_GRAVITY = 1.5;

function decodeTopCursor(
  raw?: string | null,
): { asOf: number; offset: number } | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as {
      a?: unknown;
      o?: unknown;
    };
    return typeof p.a === "number" &&
      typeof p.o === "number" &&
      Number.isInteger(p.o) &&
      p.o >= 0
      ? { asOf: p.a, offset: p.o }
      : null;
  } catch {
    return null;
  }
}

async function topPage(
  filter: FilterQuery<ICommunityPost>,
  viewer: Types.ObjectId,
  cursor?: string | null,
  limit?: number,
  pinned?: LeanPost | null,
): Promise<CommunityPostPage> {
  const take = clamp(limit);
  const decoded = decodeTopCursor(cursor);
  const asOf = new Date(decoded?.asOf ?? Date.now());
  const offset = decoded?.offset ?? 0;
  const rows = await CommunityPost.aggregate<LeanPost>([
    { $match: { ...filter, kind: "post", createdAt: { $lte: asOf } } },
    {
      $addFields: {
        score: {
          $divide: [
            {
              $add: [
                1,
                { $multiply: ["$likeCount", 2] },
                "$replyCount",
                { $multiply: ["$repostCount", 2] },
              ],
            },
            {
              $pow: [
                {
                  $add: [
                    {
                      $divide: [{ $subtract: [asOf, "$createdAt"] }, 3_600_000],
                    },
                    2,
                  ],
                },
                TOP_GRAVITY,
              ],
            },
          ],
        },
      },
    },
    { $sort: { score: -1, createdAt: -1, _id: -1 } },
    { $skip: offset },
    { $limit: take + 1 },
    { $project: { score: 0 } },
  ]);
  const hasMore = rows.length > take;
  return {
    items: await feedViews(hasMore ? rows.slice(0, take) : rows, viewer, {
      pinned: decoded ? null : pinned,
    }),
    nextCursor: hasMore
      ? Buffer.from(
          JSON.stringify({ a: asOf.getTime(), o: offset + take }),
        ).toString("base64url")
      : null,
  };
}

export type FeedSort = "latest" | "top" | "media";

/** A community's feed: Latest (posts and reposts), Top, or Media. The pinned post comes first on Latest and Top. */
export async function communityFeed(
  communityId: string,
  userId: string | Types.ObjectId,
  sort: FeedSort,
  options: { cursor?: string | null; limit?: number } = {},
): Promise<
  { ok: true; page: CommunityPostPage } | { ok: false; reason: "not_found" }
> {
  const viewer = toId(userId);
  const access = await loadCommunity(communityId, viewer);
  if (!access || !canRead(access.community, access.membership))
    return { ok: false, reason: "not_found" };
  const id = access.community._id;
  const pinned = access.community.pinnedPostId
    ? await CommunityPost.findById(
        access.community.pinnedPostId,
      ).lean<LeanPost>()
    : null;
  const base: FilterQuery<ICommunityPost> = {
    communityId: id,
    parentId: { $exists: false },
    deletedAt: { $exists: false },
  };
  if (sort === "top")
    return {
      ok: true,
      page: await topPage(base, viewer, options.cursor, options.limit, pinned),
    };
  if (sort === "media")
    return {
      ok: true,
      page: await latestPage(
        { ...base, kind: "post", mediaKind: { $exists: true } },
        viewer,
        options.cursor,
        options.limit,
      ),
    };
  return {
    ok: true,
    page: await latestPage(base, viewer, options.cursor, options.limit, pinned),
  };
}

/** The Community home: posts from communities I'm an active member of and haven't muted. */
export async function homeFeed(
  userId: string | Types.ObjectId,
  sort: "latest" | "top",
  options: { cursor?: string | null; limit?: number } = {},
): Promise<CommunityPostPage> {
  await connectToDatabase();
  const viewer = toId(userId);
  const memberships = await CommunityMember.find({
    userId: viewer,
    status: "active",
    mutedAt: { $exists: false },
  })
    .select("communityId")
    .lean();
  if (memberships.length === 0) return { items: [], nextCursor: null };
  const base: FilterQuery<ICommunityPost> = {
    communityId: { $in: memberships.map((m) => m.communityId) },
    parentId: { $exists: false },
    deletedAt: { $exists: false },
  };
  return sort === "top"
    ? topPage(base, viewer, options.cursor, options.limit)
    : latestPage(base, viewer, options.cursor, options.limit);
}

/** My bookmarks, newest saved first; ones I can no longer see are left out. */
export async function listBookmarks(
  userId: string | Types.ObjectId,
  options: { cursor?: string | null; limit?: number } = {},
): Promise<CommunityPostPage> {
  await connectToDatabase();
  const viewer = toId(userId);
  const take = clamp(options.limit);
  const conditions: FilterQuery<unknown>[] = [{ userId: viewer }];
  const decoded = options.cursor ? decodeCursor(options.cursor) : null;
  if (decoded) conditions.push(cursorFilter(decoded));
  const rows = await CommunityBookmark.find({ $and: conditions })
    .sort({ createdAt: -1, _id: -1 })
    .limit(take + 1)
    .lean();
  const hasMore = rows.length > take;
  const page = hasMore ? rows.slice(0, take) : rows;
  const posts = await CommunityPost.find({
    _id: { $in: page.map((b) => b.postId) },
    deletedAt: { $exists: false },
  }).lean<LeanPost[]>();
  const ordered = page
    .map((b) => posts.find((p) => p._id.equals(b.postId)))
    .filter((p): p is LeanPost => Boolean(p));
  // Only communities I can still read.
  const ctx = await contextFor(
    viewer,
    ordered.map((p) => p.communityId),
  );
  const readable = ordered.filter((p) => {
    const c = ctx.communities.get(p.communityId.toString());
    return (
      c && canRead(c, ctx.memberships.get(p.communityId.toString()) ?? null)
    );
  });
  const hidden = await hiddenAuthors(
    viewer,
    readable.map((p) => p.communityId),
  );
  const last = page[page.length - 1];
  return {
    items: await toViews(
      readable.filter((p) => !hidden(p)),
      ctx,
    ),
    nextCursor: hasMore && last ? encodeCursor(last.createdAt, last._id) : null,
  };
}

// ---------------------------------------------------------------------------
// Likes, reposts, bookmarks
// ---------------------------------------------------------------------------

type ToggleResult<K extends string> =
  | ({ ok: true } & Record<K, number> & { on: boolean })
  | { ok: false; reason: "not_found" | "not_member" }
  | { ok: false; reason: "rate_limited"; resetAt: Date };

/** A live post in a readable community, and whether the viewer is an active member there. */
async function interactable(postId: string, viewer: Types.ObjectId) {
  const found = await loadVisiblePost(postId, viewer);
  if (!found || found.post.deletedAt) return null;
  return found;
}

function upsertOnce<T>(op: Promise<T>) {
  return op.catch((err: { code?: number }) => {
    if (err.code === 11000) return { upsertedCount: 0 } as unknown as T;
    throw err;
  });
}

export async function setPostLike(
  postId: string,
  userId: string | Types.ObjectId,
  like: boolean,
): Promise<ToggleResult<"likeCount">> {
  await connectToDatabase();
  const viewer = toId(userId);
  const resetAt = await limited(
    `community-like:${viewer}`,
    COMMUNITY_LIKE_RATE_LIMIT,
  );
  if (resetAt) return { ok: false, reason: "rate_limited", resetAt };
  const found = await interactable(postId, viewer);
  if (!found) return { ok: false, reason: "not_found" };
  if (!isActive(found.access.membership))
    return { ok: false, reason: "not_member" };
  const { post } = found;
  if (like) {
    const r = await upsertOnce(
      CommunityPostLike.updateOne(
        { postId: post._id, userId: viewer },
        { $setOnInsert: { postId: post._id, userId: viewer } },
        { upsert: true },
      ),
    );
    if (r.upsertedCount > 0) {
      await CommunityPost.updateOne(
        { _id: post._id },
        { $inc: { likeCount: 1 } },
      );
      await createNotification({
        recipientId: post.authorId,
        actorId: viewer,
        type: "community_like",
        communityId: post.communityId,
        communityPostId: post._id,
      });
    }
  } else {
    const r = await CommunityPostLike.deleteOne({
      postId: post._id,
      userId: viewer,
    });
    if (r.deletedCount > 0) {
      await CommunityPost.updateOne(
        { _id: post._id, likeCount: { $gt: 0 } },
        { $inc: { likeCount: -1 } },
      );
      await removeCommunityPostNotification(
        "community_like",
        post.authorId,
        viewer,
        post._id,
      );
    }
  }
  const fresh = await CommunityPost.findById(post._id)
    .select("likeCount")
    .lean();
  return { ok: true, on: like, likeCount: fresh?.likeCount ?? 0 };
}

/** Repost inside the community (once per person; undoing removes it from feeds). */
export async function setRepost(
  postId: string,
  userId: string | Types.ObjectId,
  repost: boolean,
): Promise<ToggleResult<"repostCount">> {
  await connectToDatabase();
  const viewer = toId(userId);
  const resetAt = await limited(
    `community-repost:${viewer}`,
    COMMUNITY_REPOST_RATE_LIMIT,
  );
  if (resetAt) return { ok: false, reason: "rate_limited", resetAt };
  const found = await interactable(postId, viewer);
  if (!found) return { ok: false, reason: "not_found" };
  if (!isActive(found.access.membership))
    return { ok: false, reason: "not_member" };
  const { post } = found;
  if (repost) {
    const r = await upsertOnce(
      CommunityPost.updateOne(
        { kind: "repost", repostOfId: post._id, authorId: viewer },
        {
          $setOnInsert: {
            kind: "repost",
            repostOfId: post._id,
            authorId: viewer,
            communityId: post.communityId,
            media: [],
            ancestors: [],
            mentions: [],
          },
        },
        { upsert: true },
      ),
    );
    if (r.upsertedCount > 0) {
      await CommunityPost.updateOne(
        { _id: post._id },
        { $inc: { repostCount: 1 } },
      );
      await createNotification({
        recipientId: post.authorId,
        actorId: viewer,
        type: "community_repost",
        communityId: post.communityId,
        communityPostId: post._id,
      });
    }
  } else {
    const r = await CommunityPost.deleteOne({
      kind: "repost",
      repostOfId: post._id,
      authorId: viewer,
    });
    if (r.deletedCount > 0) {
      await CommunityPost.updateOne(
        { _id: post._id, repostCount: { $gt: 0 } },
        { $inc: { repostCount: -1 } },
      );
      await removeCommunityPostNotification(
        "community_repost",
        post.authorId,
        viewer,
        post._id,
      );
    }
  }
  const fresh = await CommunityPost.findById(post._id)
    .select("repostCount")
    .lean();
  return { ok: true, on: repost, repostCount: fresh?.repostCount ?? 0 };
}

/** Bookmarks are private; anyone who can read the post may save it. */
export async function setBookmark(
  postId: string,
  userId: string | Types.ObjectId,
  bookmark: boolean,
): Promise<
  | { ok: true; on: boolean }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "rate_limited"; resetAt: Date }
> {
  await connectToDatabase();
  const viewer = toId(userId);
  const resetAt = await limited(
    `community-bookmark:${viewer}`,
    COMMUNITY_BOOKMARK_RATE_LIMIT,
  );
  if (resetAt) return { ok: false, reason: "rate_limited", resetAt };
  const found = await interactable(postId, viewer);
  if (!found) return { ok: false, reason: "not_found" };
  if (bookmark)
    await upsertOnce(
      CommunityBookmark.updateOne(
        { userId: viewer, postId: found.post._id },
        { $setOnInsert: { userId: viewer, postId: found.post._id } },
        { upsert: true },
      ),
    );
  else
    await CommunityBookmark.deleteOne({
      userId: viewer,
      postId: found.post._id,
    });
  return { ok: true, on: bookmark };
}

// ---------------------------------------------------------------------------
// Deleting, removing, pinning
// ---------------------------------------------------------------------------

/** Clears a post's content and everything hanging on it; the row stays so its replies keep their place. */
async function wipe(post: LeanPost, by: "author" | "moderator") {
  const wiped = await CommunityPost.findOneAndUpdate(
    { _id: post._id, deletedAt: { $exists: false } },
    {
      $set: {
        deletedAt: new Date(),
        deletedBy: by,
        media: [],
        mentions: [],
        likeCount: 0,
        repostCount: 0,
      },
      $unset: { text: "", mediaKind: "" },
    },
  ).lean<LeanPost>();
  if (!wiped) return false; // already gone (a concurrent delete)
  const reposts = await CommunityPost.find({
    kind: "repost",
    repostOfId: post._id,
  })
    .select("_id")
    .lean();
  await Promise.all([
    CommunityPostLike.deleteMany({ postId: post._id }),
    CommunityBookmark.deleteMany({ postId: post._id }),
    CommunityPost.deleteMany({ kind: "repost", repostOfId: post._id }),
    removeNotificationsForCommunityPosts([
      post._id,
      ...reposts.map((r) => r._id),
    ]),
    Report.updateMany(
      { targetType: "community_post", targetId: post._id, status: "open" },
      { $set: { status: "reviewed" } },
    ),
    Community.updateOne(
      { _id: post.communityId, pinnedPostId: post._id },
      { $unset: { pinnedPostId: "" } },
    ),
  ]);
  if (post.parentId)
    await CommunityPost.updateOne(
      { _id: post.parentId, replyCount: { $gt: 0 } },
      { $inc: { replyCount: -1 } },
    );
  else
    await Community.updateOne(
      { _id: post.communityId, postCount: { $gt: 0 } },
      { $inc: { postCount: -1 } },
    );
  for (const m of wiped.media ?? [])
    destroyResource(
      m.publicId,
      wiped.mediaKind === "video" ? "video" : "image",
    ).catch(() => {});
  // Phase W-2: its IPFS copy is unpinned (and a paid post's encrypted files and preview go).
  await onPostGone("community_post", wiped._id, wiped.ipfs, wiped.paidPostId);
  return true;
}

/**
 * Phase A-1: Beryl's moderators remove a post or reply in any community
 * (the admin console checks the role and writes the audit log). It reads
 * as removed by a moderator. Returns the author, to notify them.
 */
export async function removePostByBeryl(
  postId: string,
): Promise<{ ok: true; authorId: Types.ObjectId } | { ok: false; reason: "not_found" }> {
  await connectToDatabase();
  if (!Types.ObjectId.isValid(postId)) return { ok: false, reason: "not_found" };
  const post = await CommunityPost.findById(postId).lean<LeanPost>();
  if (!post || post.kind !== "post" || post.deletedAt)
    return { ok: false, reason: "not_found" };
  if (!(await wipe(post, "moderator"))) return { ok: false, reason: "not_found" };
  await Report.updateMany(
    { targetType: "community_post", targetId: post._id, resolution: null },
    { $set: { resolution: "removed", resolvedAt: new Date() } },
  );
  return { ok: true, authorId: post.authorId };
}

/** The author deletes their own post or reply (no editing; delete and post again). */
export async function deletePost(
  postId: string,
  userId: string | Types.ObjectId,
): Promise<{ ok: true } | { ok: false; reason: "not_found" | "forbidden" }> {
  await connectToDatabase();
  const viewer = toId(userId);
  if (!Types.ObjectId.isValid(postId))
    return { ok: false, reason: "not_found" };
  const post = await CommunityPost.findById(postId).lean<LeanPost>();
  if (!post || post.kind !== "post" || post.deletedAt)
    return { ok: false, reason: "not_found" };
  if (!post.authorId.equals(viewer)) return { ok: false, reason: "forbidden" };
  return (await wipe(post, "author"))
    ? { ok: true }
    : { ok: false, reason: "not_found" };
}

/** A moderator removes a post (anyone's but another moderator's or the owner's, unless the owner does it). */
export async function removePost(
  postId: string,
  userId: string | Types.ObjectId,
): Promise<{ ok: true } | { ok: false; reason: "not_found" | "forbidden" }> {
  await connectToDatabase();
  const viewer = toId(userId);
  if (!Types.ObjectId.isValid(postId))
    return { ok: false, reason: "not_found" };
  const post = await CommunityPost.findById(postId).lean<LeanPost>();
  if (!post || post.kind !== "post" || post.deletedAt)
    return { ok: false, reason: "not_found" };
  const access = await loadCommunity(post.communityId, viewer);
  if (!access) return { ok: false, reason: "not_found" };
  if (!isModerator(access.membership))
    return { ok: false, reason: "forbidden" };
  const authorRole = await CommunityMember.findOne({
    communityId: post.communityId,
    userId: post.authorId,
    status: "active",
  })
    .select("role")
    .lean();
  if (
    !post.authorId.equals(viewer) &&
    authorRole &&
    authorRole.role !== "member" &&
    access.membership!.role !== "owner"
  )
    return { ok: false, reason: "forbidden" };
  return (await wipe(
    post,
    post.authorId.equals(viewer) ? "author" : "moderator",
  ))
    ? { ok: true }
    : { ok: false, reason: "not_found" };
}

/** Moderators pin one top-level post to the top of the community (pinning another replaces it). */
export async function setPinned(
  communityId: string,
  userId: string | Types.ObjectId,
  postId: string | null,
): Promise<{ ok: true } | { ok: false; reason: "not_found" | "forbidden" }> {
  const viewer = toId(userId);
  const access = await loadCommunity(communityId, viewer);
  if (!access) return { ok: false, reason: "not_found" };
  if (!isModerator(access.membership))
    return { ok: false, reason: "forbidden" };
  if (postId === null) {
    await Community.updateOne(
      { _id: access.community._id },
      { $unset: { pinnedPostId: "" } },
    );
    return { ok: true };
  }
  if (!Types.ObjectId.isValid(postId))
    return { ok: false, reason: "not_found" };
  const post = await CommunityPost.findOne({
    _id: new Types.ObjectId(postId),
    communityId: access.community._id,
    kind: "post",
    parentId: { $exists: false },
    deletedAt: { $exists: false },
  })
    .select("_id")
    .lean();
  if (!post) return { ok: false, reason: "not_found" };
  await Community.updateOne(
    { _id: access.community._id },
    { $set: { pinnedPostId: post._id } },
  );
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

/** Members report a post (one open report per person per post); the moderators are told, not who reported. */
export async function reportPost(
  postId: string,
  userId: string | Types.ObjectId,
  input: { reason: ReportReason; details?: string },
): Promise<
  | { ok: true }
  | { ok: false; reason: "not_found" | "not_member" | "own_post" }
  | { ok: false; reason: "rate_limited"; resetAt: Date }
> {
  await connectToDatabase();
  const viewer = toId(userId);
  const resetAt = await limited(
    `community-report:${viewer}`,
    COMMUNITY_REPORT_RATE_LIMIT,
  );
  if (resetAt) return { ok: false, reason: "rate_limited", resetAt };
  const found = await interactable(postId, viewer);
  if (!found) return { ok: false, reason: "not_found" };
  if (!isActive(found.access.membership))
    return { ok: false, reason: "not_member" };
  const { post } = found;
  if (post.authorId.equals(viewer)) return { ok: false, reason: "own_post" };
  const details = input.details?.trim() || undefined;
  await Report.updateOne(
    {
      reporterId: viewer,
      targetType: "community_post",
      targetId: post._id,
      status: "open",
    },
    {
      $set: {
        reason: input.reason,
        communityId: post.communityId,
        ...(details ? { details } : {}),
      },
      ...(details ? {} : { $unset: { details: "" } }),
    },
    { upsert: true },
  );
  const mods = await CommunityMember.find({
    communityId: post.communityId,
    status: "active",
    role: { $in: ["owner", "moderator"] },
  })
    .select("userId")
    .lean();
  await createNotifications(
    mods.map((m) => m.userId),
    {
      actorId: viewer,
      type: "community_report",
      communityId: post.communityId,
      communityPostId: post._id,
    },
  );
  return { ok: true };
}

export interface ReportedPostView {
  post: CommunityPostView;
  reports: number;
  /** Phase A-1: sent to Beryl's moderators. */
  escalated: boolean;
  reasons: { reason: string; count: number }[];
  details: string[];
  lastReportedAt: string;
}

/** Open reports in a community, one entry per post, most reported first (moderators). Reporters aren't shown. */
export async function listReports(
  communityId: string,
  userId: string | Types.ObjectId,
): Promise<
  | { ok: true; items: ReportedPostView[] }
  | { ok: false; reason: "not_found" | "forbidden" }
> {
  const viewer = toId(userId);
  const access = await loadCommunity(communityId, viewer);
  if (!access) return { ok: false, reason: "not_found" };
  if (!isModerator(access.membership))
    return { ok: false, reason: "forbidden" };
  const rows = await Report.find({
    targetType: "community_post",
    communityId: access.community._id,
    status: "open",
  })
    .sort({ createdAt: -1 })
    .limit(1000)
    .lean();
  const byPost = new Map<string, typeof rows>();
  for (const r of rows)
    byPost.set(r.targetId.toString(), [
      ...(byPost.get(r.targetId.toString()) ?? []),
      r,
    ]);
  const posts = await CommunityPost.find({
    _id: { $in: Array.from(byPost.keys()).map((id) => new Types.ObjectId(id)) },
    deletedAt: { $exists: false },
  }).lean<LeanPost[]>();
  const ctx = await contextFor(viewer, [access.community._id]);
  const views = await toViews(posts, ctx);
  const items = views.map((post, i) => {
    const reports = byPost.get(posts[i]!._id.toString()) ?? [];
    const counts = new Map<string, number>();
    for (const r of reports)
      counts.set(r.reason, (counts.get(r.reason) ?? 0) + 1);
    return {
      post,
      reports: reports.length,
      escalated: reports.some((r) => Boolean(r.escalatedAt)),
      reasons: Array.from(counts, ([reason, count]) => ({
        reason,
        count,
      })).sort((a, b) => b.count - a.count),
      details: reports
        .map((r) => r.details)
        .filter((d): d is string => Boolean(d))
        .slice(0, 5),
      lastReportedAt: reports[0]!.createdAt.toISOString(),
    };
  });
  items.sort(
    (a, b) =>
      b.reports - a.reports || b.lastReportedAt.localeCompare(a.lastReportedAt),
  );
  return { ok: true, items };
}

/**
 * Phase A-1: the community's moderators can't settle a report (it may
 * break Beryl's own rules, or it's about a moderator): they send it to
 * Beryl. The reports stay open and appear first in the admin console's
 * moderation queue.
 */
export async function escalateReports(
  communityId: string,
  userId: string | Types.ObjectId,
  postId: string,
): Promise<{ ok: true } | { ok: false; reason: "not_found" | "forbidden" }> {
  const viewer = toId(userId);
  const access = await loadCommunity(communityId, viewer);
  if (!access) return { ok: false, reason: "not_found" };
  if (!isModerator(access.membership))
    return { ok: false, reason: "forbidden" };
  if (!Types.ObjectId.isValid(postId))
    return { ok: false, reason: "not_found" };
  const r = await Report.updateMany(
    {
      targetType: "community_post",
      communityId: access.community._id,
      targetId: new Types.ObjectId(postId),
      status: "open",
    },
    { $set: { escalatedAt: new Date() } },
  );
  return r.matchedCount > 0 ? { ok: true } : { ok: false, reason: "not_found" };
}

/** A moderator keeps a reported post: its open reports are dismissed. */
export async function dismissReports(
  communityId: string,
  userId: string | Types.ObjectId,
  postId: string,
): Promise<{ ok: true } | { ok: false; reason: "not_found" | "forbidden" }> {
  const viewer = toId(userId);
  const access = await loadCommunity(communityId, viewer);
  if (!access) return { ok: false, reason: "not_found" };
  if (!isModerator(access.membership))
    return { ok: false, reason: "forbidden" };
  if (!Types.ObjectId.isValid(postId))
    return { ok: false, reason: "not_found" };
  const r = await Report.updateMany(
    {
      targetType: "community_post",
      communityId: access.community._id,
      targetId: new Types.ObjectId(postId),
      status: "open",
    },
    { $set: { status: "dismissed" } },
  );
  // The moderators' "a post was reported" notifications go; the reports keep their history.
  if (r.matchedCount > 0)
    await removeCommunityReportNotifications(new Types.ObjectId(postId));
  return r.matchedCount > 0 ? { ok: true } : { ok: false, reason: "not_found" };
}
