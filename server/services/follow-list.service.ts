import { Types, type FilterQuery } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { ChannelProfile } from "@/models/ChannelProfile";
import { Follow, type IFollow } from "@/models/Relationship";
import { canViewProfile, getRelationshipStates } from "@/server/services/relationship.service";
import { encodeCursor, decodeCursor, cursorFilter } from "@/server/lib/cursor-pagination";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

export interface FollowListItemView {
  userId: string;
  displayName: string;
  username: string;
  avatarUrl: string | null;
  hasChannel: boolean;
  relationship: {
    isSelf: boolean;
    isFollowing: boolean;
    isFriend: boolean;
    isBlocked: boolean;
    canMessage: boolean;
  };
}

export interface FollowListPage {
  items: FollowListItemView[];
  nextCursor: string | null;
}

export type FollowListResult =
  | { ok: true; page: FollowListPage }
  | { ok: false; reason: "blocked" | "not_found" };

function toId(id: string | Types.ObjectId): Types.ObjectId {
  return typeof id === "string" ? new Types.ObjectId(id) : id;
}

function clampLimit(limit: number | undefined): number {
  if (!limit || limit <= 0) return DEFAULT_LIMIT;
  return Math.min(limit, MAX_LIMIT);
}

/**
 * Shared implementation for both followers and following — the only
 * difference between the two is which Follow field identifies the list
 * owner and which identifies each row's user.
 */
async function buildFollowListPage(params: {
  ownerMatchField: "followerId" | "followingId";
  ownerId: Types.ObjectId;
  otherIdField: "followerId" | "followingId";
  viewerId: string | Types.ObjectId;
  cursor?: string | null;
  limit?: number;
}): Promise<FollowListPage> {
  await connectToDatabase();
  const { ownerMatchField, ownerId, otherIdField, viewerId, cursor, limit } = params;
  const viewer = toId(viewerId);
  const take = clampLimit(limit);

  const filter: Record<string, unknown> = { [ownerMatchField]: ownerId };
  if (cursor) {
    const decoded = decodeCursor(cursor);
    if (decoded) {
      // Top-level keys combine as AND: ownerMatchField = ownerId AND (cursor $or).
      Object.assign(filter, cursorFilter(decoded));
    }
  }

  const rows = await Follow.find(filter as unknown as FilterQuery<IFollow>)
    .sort({ createdAt: -1, _id: -1 })
    .limit(take + 1)
    .select(`${otherIdField} createdAt`)
    .lean();

  const hasMore = rows.length > take;
  const pageRows = hasMore ? rows.slice(0, take) : rows;
  const otherIds = pageRows.map((row) => row[otherIdField]);

  // Batch relationship lookup — ONE round-trip for the whole page, not one
  // per row. This is exactly the N+1 gap flagged in the Phase 4 plan.
  const states = await getRelationshipStates(viewer, otherIds);

  // Exclude blocked users entirely (either direction), rather than
  // showing a disabled row — matches how blocking already behaves
  // elsewhere (profile.service.ts's getPersonalProfileView/getChannelProfileView).
  const visibleIds = otherIds.filter((id) => {
    const state = states.get(id.toString());
    return !state || (!state.isBlockedByViewer && !state.isBlockedByTarget);
  });

  const [users, channels] = await Promise.all([
    User.find({ _id: { $in: visibleIds } }).select("name username avatarUrl").lean(),
    ChannelProfile.find({ userId: { $in: visibleIds } }).select("userId username displayName avatarUrl").lean(),
  ]);

  const userById = new Map(users.map((u) => [u._id.toString(), u]));
  const channelByUserId = new Map(channels.map((c) => [c.userId.toString(), c]));

  const items: FollowListItemView[] = [];
  for (const id of visibleIds) {
    const key = id.toString();
    const user = userById.get(key);
    // Guards against a Follow row pointing at a deleted account — skip
    // rather than render a broken entry.
    if (!user) continue;

    const channel = channelByUserId.get(key);
    const state = states.get(key);

    items.push({
      userId: key,
      displayName: channel ? channel.displayName : user.name,
      username: channel ? channel.username : user.username,
      avatarUrl: (channel ? channel.avatarUrl : user.avatarUrl) ?? null,
      hasChannel: Boolean(channel),
      relationship: {
        isSelf: state?.isSelf ?? false,
        isFollowing: state?.isFollowingTarget ?? false,
        isFriend: state?.isFriend ?? false,
        isBlocked: false,
        canMessage: state ? (!state.isSelf && state.isFriend) : false,
      },
    });
  }

  const lastRow = pageRows[pageRows.length - 1];
  const nextCursor = hasMore && lastRow ? encodeCursor(lastRow.createdAt, lastRow._id) : null;

  return { items, nextCursor };
}

export async function getFollowersList(
  targetUserId: string | Types.ObjectId,
  viewerId: string | Types.ObjectId,
  options?: { cursor?: string | null; limit?: number }
): Promise<FollowListResult> {
  await connectToDatabase();
  const owner = toId(targetUserId);

  const targetExists = await User.exists({ _id: owner });
  if (!targetExists) return { ok: false, reason: "not_found" };

  const permission = await canViewProfile(viewerId, owner);
  if (!permission.allowed) return { ok: false, reason: "blocked" };

  const page = await buildFollowListPage({
    ownerMatchField: "followingId",
    ownerId: owner,
    otherIdField: "followerId",
    viewerId,
    cursor: options?.cursor,
    limit: options?.limit,
  });

  return { ok: true, page };
}

export async function getFollowingList(
  targetUserId: string | Types.ObjectId,
  viewerId: string | Types.ObjectId,
  options?: { cursor?: string | null; limit?: number }
): Promise<FollowListResult> {
  await connectToDatabase();
  const owner = toId(targetUserId);

  const targetExists = await User.exists({ _id: owner });
  if (!targetExists) return { ok: false, reason: "not_found" };

  const permission = await canViewProfile(viewerId, owner);
  if (!permission.allowed) return { ok: false, reason: "blocked" };

  const page = await buildFollowListPage({
    ownerMatchField: "followerId",
    ownerId: owner,
    otherIdField: "followingId",
    viewerId,
    cursor: options?.cursor,
    limit: options?.limit,
  });

  return { ok: true, page };
}
