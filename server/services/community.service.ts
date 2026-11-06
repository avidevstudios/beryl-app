import { Types, type FilterQuery } from "mongoose";
import { realmHiddenIds } from "@/server/demo/realm";
import { customAlphabet } from "nanoid";
import { connectToDatabase } from "@/lib/mongodb";
import {
  Community,
  CommunityBookmark,
  CommunityMember,
  CommunityPost,
  CommunityPostLike,
  type ICommunity,
} from "@/models/Community";
import { Report } from "@/models/Misc";
import { User } from "@/models/User";
import { rateLimiter } from "@/server/lib/rate-limit";
import { verifyUploadedAsset } from "@/server/services/media.service";
import { destroyResource } from "@/server/services/media/cloudinary";
import {
  createNotification,
  createNotifications,
  removeCommunityJoinRequestNotifications,
  removeNotificationsForCommunity,
} from "@/server/services/notification.service";
import {
  blockedIdsFor,
  canRead,
  isActive,
  isModerator,
  isOwner,
  loadCommunity,
  membershipOf,
  toId,
  type CommunityLean,
  type MembershipLean,
} from "@/server/services/community-permission.service";
import {
  slugifyCommunityName,
  topicLabel,
  type CommunityJoinType,
} from "@/lib/community-config";
import type { MediaRejectionReason, UploadedAssetRef } from "@/types/media";

/**
 * Phase C-2: communities and memberships. Posts live in
 * community-post.service.ts. Permissions come from
 * community-permission.service.ts; every action here checks them.
 */

export const COMMUNITY_CREATE_RATE_LIMIT = {
  limit: 5,
  windowSeconds: 24 * 60 * 60,
};
export const COMMUNITY_JOIN_RATE_LIMIT = { limit: 30, windowSeconds: 60 * 60 };
export const COMMUNITY_MOD_RATE_LIMIT = { limit: 120, windowSeconds: 60 * 60 };

const slugSuffix = customAlphabet("abcdefghijkmnpqrstuvwxyz23456789", 5);

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

export interface CommunityPersonView {
  userId: string;
  name: string;
  username: string;
  avatarUrl: string | null;
}

export interface CommunityView {
  communityId: string;
  slug: string;
  name: string;
  description: string | null;
  topic: string;
  topicLabel: string;
  bannerUrl: string | null;
  avatarUrl: string | null;
  rules: { title: string; details: string | null }[];
  joinType: CommunityJoinType;
  memberCount: number;
  postCount: number;
  createdAt: string;
  viewer: {
    role: "owner" | "moderator" | "member" | null;
    /** null: not a member and no request. */
    status: "active" | "pending" | null;
    muted: boolean;
    canRead: boolean;
    canPost: boolean;
    canModerate: boolean;
    isOwner: boolean;
  };
}

export function toCommunityView(
  c: CommunityLean,
  m: MembershipLean | null,
): CommunityView {
  return {
    communityId: c._id.toString(),
    slug: c.slug,
    name: c.name,
    description: c.description ?? null,
    topic: c.topic,
    topicLabel: topicLabel(c.topic),
    bannerUrl: c.banner?.url ?? null,
    avatarUrl: c.avatar?.url ?? null,
    rules: (c.rules ?? []).map((r) => ({
      title: r.title,
      details: r.details ?? null,
    })),
    joinType: c.joinType,
    memberCount: c.memberCount,
    postCount: c.postCount,
    createdAt: c.createdAt.toISOString(),
    viewer: {
      role: isActive(m) ? m.role : null,
      status: m && m.status !== "banned" ? m.status : null,
      muted: Boolean(isActive(m) && m.mutedAt),
      canRead: canRead(c, m),
      canPost: isActive(m),
      canModerate: isModerator(m),
      isOwner: isOwner(m),
    },
  };
}

async function viewsFor(
  communities: CommunityLean[],
  viewer: Types.ObjectId,
): Promise<CommunityView[]> {
  if (communities.length === 0) return [];
  const memberships = await CommunityMember.find({
    userId: viewer,
    communityId: { $in: communities.map((c) => c._id) },
  })
    .select("communityId userId role status mutedAt createdAt")
    .lean<MembershipLean[]>();
  const byCommunity = new Map(
    memberships.map((m) => [m.communityId.toString(), m]),
  );
  return communities.map((c) =>
    toCommunityView(c, byCommunity.get(c._id.toString()) ?? null),
  );
}

// ---------------------------------------------------------------------------
// Create, edit, delete
// ---------------------------------------------------------------------------

export interface CommunityInput {
  name: string;
  description?: string;
  topic: string;
  rules: { title: string; details?: string }[];
  joinType: CommunityJoinType;
}

export type CreateCommunityResult =
  | { ok: true; community: CommunityView }
  | { ok: false; reason: "rate_limited"; resetAt: Date }
  | { ok: false; reason: "name_taken" };

function cleanRules(rules: CommunityInput["rules"]) {
  return rules
    .map((r) => ({
      title: r.title.trim(),
      ...(r.details?.trim() ? { details: r.details.trim() } : {}),
    }))
    .filter((r) => r.title.length > 0);
}

/** Anyone signed in can create a community; they become its owner and first member. */
export async function createCommunity(
  userId: string | Types.ObjectId,
  input: CommunityInput,
): Promise<CreateCommunityResult> {
  await connectToDatabase();
  const owner = toId(userId);
  const limit = await rateLimiter.consume(
    `community-create:${owner}`,
    COMMUNITY_CREATE_RATE_LIMIT.limit,
    COMMUNITY_CREATE_RATE_LIMIT.windowSeconds,
  );
  if (!limit.allowed)
    return { ok: false, reason: "rate_limited", resetAt: limit.resetAt };

  const name = input.name.trim().replace(/\s+/g, " ");
  // Names are unique, ignoring case, so two communities can't pass as each other.
  if (await Community.exists({ nameLower: name.toLowerCase() }))
    return { ok: false, reason: "name_taken" };

  const base = slugifyCommunityName(name);
  let slug = base;
  for (let attempt = 0; await Community.exists({ slug }); attempt++)
    slug = `${base}-${slugSuffix()}`;

  const description = input.description?.trim() || undefined;
  const created = await Community.create({
    name,
    nameLower: name.toLowerCase(),
    slug,
    ...(description ? { description } : {}),
    topic: input.topic,
    rules: cleanRules(input.rules),
    joinType: input.joinType,
    ownerId: owner,
    memberCount: 1,
  });
  await CommunityMember.create({
    communityId: created._id,
    userId: owner,
    role: "owner",
    status: "active",
    rulesAcceptedAt: new Date(),
  });
  const membership = await membershipOf(created._id, owner);
  return {
    ok: true,
    community: toCommunityView(
      created.toObject() as unknown as CommunityLean,
      membership,
    ),
  };
}

export interface CommunityChanges extends Partial<CommunityInput> {
  /** A verified upload (purpose community_image), or null to remove. */
  banner?: UploadedAssetRef | null;
  avatar?: UploadedAssetRef | null;
}

export type UpdateCommunityResult =
  | { ok: true; community: CommunityView }
  | { ok: false; reason: "not_found" | "forbidden" | "name_taken" }
  | {
      ok: false;
      reason: "invalid_attachment";
      attachmentReason: MediaRejectionReason;
    };

/** The owner edits the community. The slug (its link) never changes. */
export async function updateCommunity(
  communityId: string,
  userId: string | Types.ObjectId,
  changes: CommunityChanges,
): Promise<UpdateCommunityResult> {
  const viewer = toId(userId);
  const access = await loadCommunity(communityId, viewer);
  if (!access) return { ok: false, reason: "not_found" };
  if (!isOwner(access.membership)) return { ok: false, reason: "forbidden" };
  const { community } = access;

  const set: Record<string, unknown> = {};
  const unset: Record<string, ""> = {};
  if (changes.name !== undefined) {
    const name = changes.name.trim().replace(/\s+/g, " ");
    if (
      name.toLowerCase() !== community.name.toLowerCase() &&
      (await Community.exists({
        nameLower: name.toLowerCase(),
        _id: { $ne: community._id },
      }))
    ) {
      return { ok: false, reason: "name_taken" };
    }
    set.name = name;
    set.nameLower = name.toLowerCase();
  }
  if (changes.description !== undefined) {
    if (changes.description.trim())
      set.description = changes.description.trim();
    else unset.description = "";
  }
  if (changes.topic !== undefined) set.topic = changes.topic;
  if (changes.rules !== undefined) set.rules = cleanRules(changes.rules);
  if (changes.joinType !== undefined) set.joinType = changes.joinType;

  const oldFiles: string[] = [];
  for (const field of ["banner", "avatar"] as const) {
    const ref = changes[field];
    if (ref === undefined) continue;
    if (community[field]) oldFiles.push(community[field]!.publicId);
    if (ref === null) {
      unset[field] = "";
      continue;
    }
    if (ref.kind !== "image")
      return {
        ok: false,
        reason: "invalid_attachment",
        attachmentReason: "kind_not_allowed",
      };
    const verified = await verifyUploadedAsset(ref, {
      purpose: "community_image",
      targetId: community._id,
      uploaderId: viewer,
    });
    if (!verified.ok)
      return {
        ok: false,
        reason: "invalid_attachment",
        attachmentReason: verified.reason,
      };
    set[field] = { url: verified.attachment.url, publicId: ref.publicId };
  }

  const update: Record<string, unknown> = {};
  if (Object.keys(set).length) update.$set = set;
  if (Object.keys(unset).length) update.$unset = unset;
  if (Object.keys(update).length)
    await Community.updateOne({ _id: community._id }, update);
  for (const publicId of oldFiles)
    destroyResource(publicId, "image").catch(() => {});

  const fresh = await Community.findById(community._id).lean<CommunityLean>();
  return { ok: true, community: toCommunityView(fresh!, access.membership) };
}

/** The owner deletes the community: members, posts, likes, bookmarks, reports, notifications and files all go. */
export async function deleteCommunity(
  communityId: string,
  userId: string | Types.ObjectId,
): Promise<{ ok: true } | { ok: false; reason: "not_found" | "forbidden" }> {
  const access = await loadCommunity(communityId, userId);
  if (!access) return { ok: false, reason: "not_found" };
  if (!isOwner(access.membership)) return { ok: false, reason: "forbidden" };
  const id = access.community._id;
  const deleted = await Community.findOneAndDelete({
    _id: id,
  }).lean<CommunityLean>();
  if (!deleted) return { ok: false, reason: "not_found" };

  const posts = await CommunityPost.find({ communityId: id })
    .select("_id media mediaKind")
    .lean();
  const postIds = posts.map((p) => p._id);
  await Promise.all([
    CommunityMember.deleteMany({ communityId: id }),
    CommunityPost.deleteMany({ communityId: id }),
    CommunityPostLike.deleteMany({ postId: { $in: postIds } }),
    CommunityBookmark.deleteMany({ postId: { $in: postIds } }),
    Report.deleteMany({ communityId: id }),
    removeNotificationsForCommunity(id),
  ]);
  for (const file of [deleted.banner, deleted.avatar])
    if (file) destroyResource(file.publicId, "image").catch(() => {});
  for (const p of posts)
    for (const m of p.media ?? [])
      destroyResource(
        m.publicId,
        p.mediaKind === "video" ? "video" : "image",
      ).catch(() => {});
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Reading and discovery
// ---------------------------------------------------------------------------

export async function getCommunityBySlug(
  slug: string,
  userId: string | Types.ObjectId,
): Promise<CommunityView | null> {
  await connectToDatabase();
  const found = await Community.findOne({ slug: slug.toLowerCase() })
    .select("_id")
    .lean();
  if (!found) return null;
  const access = await loadCommunity(found._id, userId);
  return access ? toCommunityView(access.community, access.membership) : null;
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Communities I'm banned from never show up anywhere. */
async function bannedCommunityIds(
  viewer: Types.ObjectId,
): Promise<Types.ObjectId[]> {
  const rows = await CommunityMember.find({ userId: viewer, status: "banned" })
    .select("communityId")
    .lean();
  return rows.map((r) => r.communityId);
}

function decodeOffset(cursor?: string | null): number {
  const n = cursor
    ? Number.parseInt(Buffer.from(cursor, "base64url").toString("utf8"), 10)
    : 0;
  return Number.isInteger(n) && n > 0 && n < 10_000 ? n : 0;
}
const encodeOffset = (n: number) =>
  Buffer.from(String(n)).toString("base64url");

export interface CommunityPage {
  items: CommunityView[];
  nextCursor: string | null;
}

/** Search by name and browse by topic, most members first. */
export async function listCommunities(
  userId: string | Types.ObjectId,
  options: {
    q?: string;
    topic?: string;
    cursor?: string | null;
    limit?: number;
  } = {},
): Promise<CommunityPage> {
  await connectToDatabase();
  const viewer = toId(userId);
  const take = Math.min(Math.max(options.limit ?? 20, 1), 50);
  const offset = decodeOffset(options.cursor);
  const filter: FilterQuery<ICommunity> = {};
  const q = options.q?.trim().toLowerCase();
  if (q) filter.nameLower = { $regex: escapeRegex(q) };
  if (options.topic) filter.topic = options.topic;
  const banned = await bannedCommunityIds(viewer);
  if (banned.length) filter._id = { $nin: banned };
  // Phase DEMO: communities from the other side of demo mode never show up.
  const hiddenOwners = await realmHiddenIds(viewer);
  if (hiddenOwners.length) filter.ownerId = { $nin: hiddenOwners };
  const rows = await Community.find(filter)
    .sort({ memberCount: -1, _id: -1 })
    .skip(offset)
    .limit(take + 1)
    .lean<CommunityLean[]>();
  const hasMore = rows.length > take;
  return {
    items: await viewsFor(rows.slice(0, take), viewer),
    nextCursor: hasMore ? encodeOffset(offset + take) : null,
  };
}

/** Communities I haven't joined: first in the topics of the ones I'm in, then the biggest. */
export async function suggestedCommunities(
  userId: string | Types.ObjectId,
  limit = 6,
): Promise<CommunityView[]> {
  await connectToDatabase();
  const viewer = toId(userId);
  const mine = await CommunityMember.find({ userId: viewer })
    .select("communityId")
    .lean();
  const exclude = mine.map((m) => m.communityId);
  const myTopics = exclude.length
    ? await Community.distinct("topic", { _id: { $in: exclude } })
    : [];
  // Phase DEMO: never suggest a community from the other side of demo mode.
  const hiddenOwners = await realmHiddenIds(viewer);
  const picked: CommunityLean[] = [];
  if (myTopics.length) {
    picked.push(
      ...(await Community.find({
        _id: { $nin: exclude },
        topic: { $in: myTopics },
        ownerId: { $nin: hiddenOwners },
      })
        .sort({ memberCount: -1, _id: -1 })
        .limit(limit)
        .lean<CommunityLean[]>()),
    );
  }
  if (picked.length < limit) {
    const taken = [...exclude, ...picked.map((c) => c._id)];
    picked.push(
      ...(await Community.find({ _id: { $nin: taken }, ownerId: { $nin: hiddenOwners } })
        .sort({ memberCount: -1, _id: -1 })
        .limit(limit - picked.length)
        .lean<CommunityLean[]>()),
    );
  }
  return viewsFor(picked, viewer);
}

/** Communities I'm an active member of, by name. */
export async function myCommunities(
  userId: string | Types.ObjectId,
): Promise<CommunityView[]> {
  await connectToDatabase();
  const viewer = toId(userId);
  const rows = await CommunityMember.find({ userId: viewer, status: "active" })
    .select("communityId")
    .lean();
  const communities = await Community.find({
    _id: { $in: rows.map((r) => r.communityId) },
  })
    .sort({ nameLower: 1 })
    .lean<CommunityLean[]>();
  return viewsFor(communities, viewer);
}

// ---------------------------------------------------------------------------
// Joining, leaving, muting
// ---------------------------------------------------------------------------

export type JoinResult =
  | { ok: true; status: "active" | "pending" }
  | { ok: false; reason: "not_found" | "rules_not_accepted" }
  | { ok: false; reason: "rate_limited"; resetAt: Date };

/**
 * Joining needs the rules accepted. Open communities: you're in. Request to
 * join: a pending request, and the moderators are told.
 */
export async function joinCommunity(
  communityId: string,
  userId: string | Types.ObjectId,
  acceptRules: boolean,
): Promise<JoinResult> {
  const viewer = toId(userId);
  const access = await loadCommunity(communityId, viewer);
  if (!access) return { ok: false, reason: "not_found" };
  if (!acceptRules) return { ok: false, reason: "rules_not_accepted" };
  const { community, membership } = access;
  if (membership)
    return {
      ok: true,
      status: membership.status === "active" ? "active" : "pending",
    };

  const limit = await rateLimiter.consume(
    `community-join:${viewer}`,
    COMMUNITY_JOIN_RATE_LIMIT.limit,
    COMMUNITY_JOIN_RATE_LIMIT.windowSeconds,
  );
  if (!limit.allowed)
    return { ok: false, reason: "rate_limited", resetAt: limit.resetAt };

  const status = community.joinType === "open" ? "active" : "pending";
  const inserted = await CommunityMember.updateOne(
    { communityId: community._id, userId: viewer },
    {
      $setOnInsert: {
        communityId: community._id,
        userId: viewer,
        role: "member",
        status,
        rulesAcceptedAt: new Date(),
      },
    },
    { upsert: true },
  ).catch((err: { code?: number }) => {
    if (err.code === 11000) return { upsertedCount: 0 };
    throw err;
  });
  if (inserted.upsertedCount > 0) {
    if (status === "active")
      await Community.updateOne(
        { _id: community._id },
        { $inc: { memberCount: 1 } },
      );
    else {
      const mods = await CommunityMember.find({
        communityId: community._id,
        status: "active",
        role: { $in: ["owner", "moderator"] },
      })
        .select("userId")
        .lean();
      await createNotifications(
        mods.map((m) => m.userId),
        {
          actorId: viewer,
          type: "community_join_request",
          communityId: community._id,
        },
      );
    }
  }
  return { ok: true, status };
}

/** Leave (or withdraw a request). The owner can't leave; they delete the community instead. */
export async function leaveCommunity(
  communityId: string,
  userId: string | Types.ObjectId,
): Promise<
  { ok: true } | { ok: false; reason: "not_found" | "owner_cannot_leave" }
> {
  const viewer = toId(userId);
  const access = await loadCommunity(communityId, viewer);
  if (!access || !access.membership) return { ok: false, reason: "not_found" };
  if (access.membership.role === "owner")
    return { ok: false, reason: "owner_cannot_leave" };
  const removed = await CommunityMember.deleteOne({
    _id: access.membership._id,
    status: { $in: ["active", "pending"] },
  });
  if (removed.deletedCount > 0) {
    if (access.membership.status === "active")
      await Community.updateOne(
        { _id: access.community._id, memberCount: { $gt: 0 } },
        { $inc: { memberCount: -1 } },
      );
    else
      await removeCommunityJoinRequestNotifications(
        access.community._id,
        viewer,
      );
  }
  return { ok: true };
}

/** A member mutes a community: it leaves their home feed (still readable on its own page). */
export async function setCommunityMuted(
  communityId: string,
  userId: string | Types.ObjectId,
  muted: boolean,
): Promise<{ ok: true } | { ok: false; reason: "not_found" | "not_member" }> {
  const access = await loadCommunity(communityId, userId);
  if (!access) return { ok: false, reason: "not_found" };
  if (!isActive(access.membership)) return { ok: false, reason: "not_member" };
  await CommunityMember.updateOne(
    { _id: access.membership._id },
    muted ? { $set: { mutedAt: new Date() } } : { $unset: { mutedAt: "" } },
  );
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Members and moderation of members
// ---------------------------------------------------------------------------

export interface CommunityMemberView extends CommunityPersonView {
  role: "owner" | "moderator" | "member";
  status: "active" | "pending" | "banned";
  since: string;
}

export interface MemberPage {
  items: CommunityMemberView[];
  nextCursor: string | null;
}

async function memberViews(
  rows: MembershipLean[],
  hide: Types.ObjectId[] = [],
): Promise<CommunityMemberView[]> {
  const visible = rows.filter((r) => !hide.some((h) => h.equals(r.userId)));
  const users = await User.find({ _id: { $in: visible.map((r) => r.userId) } })
    .select("name username avatarUrl")
    .lean();
  const byId = new Map(users.map((u) => [u._id.toString(), u]));
  return visible.flatMap((r) => {
    const u = byId.get(r.userId.toString());
    if (!u) return [];
    return [
      {
        userId: u._id.toString(),
        name: u.name,
        username: u.username,
        avatarUrl: u.avatarUrl ?? null,
        role: r.role,
        status: r.status,
        since: r.createdAt.toISOString(),
      },
    ];
  });
}

const ROLE_ORDER = { owner: 0, moderator: 1, member: 2 } as const;

/** Members anyone who can read the community may see: owner and moderators first, then newest. Blocked people are left out. */
export async function listMembers(
  communityId: string,
  userId: string | Types.ObjectId,
  options: {
    cursor?: string | null;
    limit?: number;
    moderatorsOnly?: boolean;
  } = {},
): Promise<
  { ok: true; page: MemberPage } | { ok: false; reason: "not_found" }
> {
  const viewer = toId(userId);
  const access = await loadCommunity(communityId, viewer);
  if (!access || !canRead(access.community, access.membership))
    return { ok: false, reason: "not_found" };
  const take = Math.min(Math.max(options.limit ?? 30, 1), 100);
  const offset = decodeOffset(options.cursor);
  const filter: FilterQuery<unknown> = {
    communityId: access.community._id,
    status: "active",
  };
  if (options.moderatorsOnly) filter.role = { $in: ["owner", "moderator"] };
  const rows = await CommunityMember.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .lean<MembershipLean[]>();
  rows.sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role]);
  const page = rows.slice(offset, offset + take);
  return {
    ok: true,
    page: {
      items: await memberViews(page, await blockedIdsFor(viewer)),
      nextCursor:
        rows.length > offset + take ? encodeOffset(offset + take) : null,
    },
  };
}

type ModReason = "not_found" | "forbidden";
type ModResult =
  | { ok: true }
  | { ok: false; reason: ModReason | "rate_limited"; resetAt?: Date };

async function modAccess(communityId: string, userId: Types.ObjectId) {
  const access = await loadCommunity(communityId, userId);
  if (!access) return { error: "not_found" as const };
  if (!isModerator(access.membership)) return { error: "forbidden" as const };
  const limit = await rateLimiter.consume(
    `community-mod:${userId}`,
    COMMUNITY_MOD_RATE_LIMIT.limit,
    COMMUNITY_MOD_RATE_LIMIT.windowSeconds,
  );
  if (!limit.allowed)
    return { error: "rate_limited" as const, resetAt: limit.resetAt };
  return { access };
}

/** Join requests, oldest first (moderators). */
export async function listJoinRequests(
  communityId: string,
  userId: string | Types.ObjectId,
): Promise<
  { ok: true; items: CommunityMemberView[] } | { ok: false; reason: ModReason }
> {
  const viewer = toId(userId);
  const access = await loadCommunity(communityId, viewer);
  if (!access) return { ok: false, reason: "not_found" };
  if (!isModerator(access.membership))
    return { ok: false, reason: "forbidden" };
  const rows = await CommunityMember.find({
    communityId: access.community._id,
    status: "pending",
  })
    .sort({ createdAt: 1 })
    .limit(200)
    .lean<MembershipLean[]>();
  return { ok: true, items: await memberViews(rows) };
}

/** Approve (they become a member and are told) or decline (the request goes). */
export async function answerJoinRequest(
  communityId: string,
  userId: string | Types.ObjectId,
  requesterId: string,
  approve: boolean,
): Promise<ModResult> {
  const mod = toId(userId);
  const got = await modAccess(communityId, mod);
  if ("error" in got)
    return { ok: false, reason: got.error!, resetAt: got.resetAt };
  if (!Types.ObjectId.isValid(requesterId))
    return { ok: false, reason: "not_found" };
  const requester = new Types.ObjectId(requesterId);
  const community = got.access.community;
  if (approve) {
    const updated = await CommunityMember.updateOne(
      { communityId: community._id, userId: requester, status: "pending" },
      { $set: { status: "active" } },
    );
    if (updated.modifiedCount === 0) return { ok: false, reason: "not_found" };
    await Community.updateOne(
      { _id: community._id },
      { $inc: { memberCount: 1 } },
    );
    await createNotification({
      recipientId: requester,
      actorId: mod,
      type: "community_join_approved",
      communityId: community._id,
    });
  } else {
    const removed = await CommunityMember.deleteOne({
      communityId: community._id,
      userId: requester,
      status: "pending",
    });
    if (removed.deletedCount === 0) return { ok: false, reason: "not_found" };
  }
  await removeCommunityJoinRequestNotifications(community._id, requester);
  return { ok: true };
}

/**
 * Who may act on whom: nobody acts on the owner or on themselves; only the
 * owner acts on a moderator; moderators act on members.
 */
function outranks(
  actor: MembershipLean,
  target: MembershipLean | null,
): boolean {
  if (!target) return true;
  if (target.userId.equals(actor.userId) || target.role === "owner")
    return false;
  if (target.role === "moderator") return actor.role === "owner";
  return true;
}

/** The owner makes a member a moderator, or a moderator a member again. */
export async function setModerator(
  communityId: string,
  userId: string | Types.ObjectId,
  targetId: string,
  moderator: boolean,
): Promise<ModResult> {
  const owner = toId(userId);
  const got = await modAccess(communityId, owner);
  if ("error" in got)
    return { ok: false, reason: got.error!, resetAt: got.resetAt };
  if (!isOwner(got.access.membership))
    return { ok: false, reason: "forbidden" };
  if (!Types.ObjectId.isValid(targetId))
    return { ok: false, reason: "not_found" };
  const target = await membershipOf(
    got.access.community._id,
    new Types.ObjectId(targetId),
  );
  if (!isActive(target) || target.role === "owner")
    return { ok: false, reason: "not_found" };
  await CommunityMember.updateOne(
    { _id: target._id },
    { $set: { role: moderator ? "moderator" : "member" } },
  );
  return { ok: true };
}

/** A moderator removes a member (they can join again). */
export async function removeMember(
  communityId: string,
  userId: string | Types.ObjectId,
  targetId: string,
): Promise<ModResult> {
  const mod = toId(userId);
  const got = await modAccess(communityId, mod);
  if ("error" in got)
    return { ok: false, reason: got.error!, resetAt: got.resetAt };
  if (!Types.ObjectId.isValid(targetId))
    return { ok: false, reason: "not_found" };
  const target = await membershipOf(
    got.access.community._id,
    new Types.ObjectId(targetId),
  );
  if (!isActive(target)) return { ok: false, reason: "not_found" };
  if (!outranks(got.access.membership!, target))
    return { ok: false, reason: "forbidden" };
  const removed = await CommunityMember.deleteOne({
    _id: target._id,
    status: "active",
  });
  if (removed.deletedCount > 0)
    await Community.updateOne(
      { _id: got.access.community._id, memberCount: { $gt: 0 } },
      { $inc: { memberCount: -1 } },
    );
  return { ok: true };
}

/**
 * A moderator bans someone: they leave, can't rejoin or request, can't see
 * the community at all, and their posts there are hidden. Works on anyone,
 * member or not (a reported poster who already left, say).
 */
export async function banMember(
  communityId: string,
  userId: string | Types.ObjectId,
  targetId: string,
): Promise<ModResult> {
  const mod = toId(userId);
  const got = await modAccess(communityId, mod);
  if ("error" in got)
    return { ok: false, reason: got.error!, resetAt: got.resetAt };
  if (!Types.ObjectId.isValid(targetId))
    return { ok: false, reason: "not_found" };
  const targetUser = new Types.ObjectId(targetId);
  if (!(await User.exists({ _id: targetUser })))
    return { ok: false, reason: "not_found" };
  const community = got.access.community;
  const target = await membershipOf(community._id, targetUser);
  if (!outranks(got.access.membership!, target))
    return { ok: false, reason: "forbidden" };
  if (target?.status === "banned") return { ok: true };
  await CommunityMember.updateOne(
    { communityId: community._id, userId: targetUser },
    {
      $set: { status: "banned", role: "member" },
      $unset: { mutedAt: "" },
      $setOnInsert: { communityId: community._id, userId: targetUser },
    },
    { upsert: true },
  );
  if (target?.status === "active")
    await Community.updateOne(
      { _id: community._id, memberCount: { $gt: 0 } },
      { $inc: { memberCount: -1 } },
    );
  if (target?.status === "pending")
    await removeCommunityJoinRequestNotifications(community._id, targetUser);
  return { ok: true };
}

/** Lift a ban: the person can join again (they aren't a member until they do). */
export async function unbanMember(
  communityId: string,
  userId: string | Types.ObjectId,
  targetId: string,
): Promise<ModResult> {
  const mod = toId(userId);
  const got = await modAccess(communityId, mod);
  if ("error" in got)
    return { ok: false, reason: got.error!, resetAt: got.resetAt };
  if (!Types.ObjectId.isValid(targetId))
    return { ok: false, reason: "not_found" };
  const removed = await CommunityMember.deleteOne({
    communityId: got.access.community._id,
    userId: new Types.ObjectId(targetId),
    status: "banned",
  });
  return removed.deletedCount > 0
    ? { ok: true }
    : { ok: false, reason: "not_found" };
}

export async function listBanned(
  communityId: string,
  userId: string | Types.ObjectId,
): Promise<
  { ok: true; items: CommunityMemberView[] } | { ok: false; reason: ModReason }
> {
  const viewer = toId(userId);
  const access = await loadCommunity(communityId, viewer);
  if (!access) return { ok: false, reason: "not_found" };
  if (!isModerator(access.membership))
    return { ok: false, reason: "forbidden" };
  const rows = await CommunityMember.find({
    communityId: access.community._id,
    status: "banned",
  })
    .sort({ updatedAt: -1 })
    .limit(500)
    .lean<MembershipLean[]>();
  return { ok: true, items: await memberViews(rows) };
}
