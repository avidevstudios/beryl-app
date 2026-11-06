import { Types } from "mongoose";
import { realmSeparatedPair, withRealmHidden } from "@/server/demo/realm";
import { connectToDatabase } from "@/lib/mongodb";
import {
  Community,
  CommunityMember,
  type ICommunity,
  type ICommunityMember,
} from "@/models/Community";
import { Block } from "@/models/Relationship";

/**
 * Phase C-2: who may do what in a community. Every community service and
 * route asks here; nothing trusts the client.
 *
 * - Read: open communities, anyone signed in who isn't banned there;
 *   request-to-join communities, active members only. Someone who can't
 *   read gets "not found", so a hidden community's posts aren't revealed.
 * - Post, reply, like, repost, report: active members.
 * - Moderate (remove posts, pin, remove or ban members, join requests,
 *   reports): the owner and moderators.
 * - Edit or delete the community, add or remove moderators: the owner.
 */

export type MembershipLean = Pick<
  ICommunityMember,
  "_id" | "communityId" | "userId" | "role" | "status" | "mutedAt" | "createdAt"
>;
export type CommunityLean = Pick<
  ICommunity,
  | "_id"
  | "name"
  | "slug"
  | "description"
  | "topic"
  | "banner"
  | "avatar"
  | "rules"
  | "joinType"
  | "ownerId"
  | "memberCount"
  | "postCount"
  | "pinnedPostId"
  | "createdAt"
>;

export function toId(id: string | Types.ObjectId): Types.ObjectId {
  return typeof id === "string" ? new Types.ObjectId(id) : id;
}

export async function membershipOf(
  communityId: Types.ObjectId,
  userId: Types.ObjectId,
): Promise<MembershipLean | null> {
  return CommunityMember.findOne({ communityId, userId })
    .select("communityId userId role status mutedAt createdAt")
    .lean<MembershipLean>();
}

export const isActive = (m: MembershipLean | null): m is MembershipLean =>
  m?.status === "active";
export const isModerator = (m: MembershipLean | null) =>
  isActive(m) && (m.role === "owner" || m.role === "moderator");
export const isOwner = (m: MembershipLean | null) =>
  isActive(m) && m.role === "owner";

export function canRead(
  community: Pick<CommunityLean, "joinType">,
  m: MembershipLean | null,
): boolean {
  if (m?.status === "banned") return false;
  return community.joinType === "open" || isActive(m);
}

export interface CommunityAccess {
  community: CommunityLean;
  membership: MembershipLean | null;
}

/** The community and the viewer's membership, if the viewer may at least see it exists (not banned). */
export async function loadCommunity(
  communityId: string | Types.ObjectId,
  userId: string | Types.ObjectId,
): Promise<CommunityAccess | null> {
  await connectToDatabase();
  if (typeof communityId === "string" && !Types.ObjectId.isValid(communityId))
    return null;
  const id = toId(communityId);
  const viewer = toId(userId);
  const [community, membership] = await Promise.all([
    Community.findById(id).lean<CommunityLean>(),
    membershipOf(id, viewer),
  ]);
  if (!community || membership?.status === "banned") return null;
  // Phase DEMO: a community owned on the other side of demo mode doesn't exist for the viewer.
  if (await realmSeparatedPair(viewer, community.ownerId)) return null;
  return { community, membership };
}

/** Used by the upload service: only the owner uploads a banner or avatar. */
export async function canEditCommunity(
  communityId: string,
  userId: string | Types.ObjectId,
): Promise<boolean> {
  if (!Types.ObjectId.isValid(communityId)) return false;
  await connectToDatabase();
  return isOwner(
    await membershipOf(new Types.ObjectId(communityId), toId(userId)),
  );
}

/** Used by the upload service: only active members upload post media. */
export async function canPostInCommunity(
  communityId: string,
  userId: string | Types.ObjectId,
): Promise<boolean> {
  if (!Types.ObjectId.isValid(communityId)) return false;
  await connectToDatabase();
  return isActive(
    await membershipOf(new Types.ObjectId(communityId), toId(userId)),
  );
}

/** Everyone with a block against `viewer`, either direction. */
export async function blockedIdsFor(
  viewer: Types.ObjectId,
): Promise<Types.ObjectId[]> {
  const blocks = await Block.find({
    $or: [{ blockerId: viewer }, { blockedId: viewer }],
  })
    .select("blockerId blockedId")
    .lean();
  // Phase DEMO: demo and real accounts are hidden from each other like a block (server/demo/realm.ts).
  return withRealmHidden(
    viewer,
    blocks.map((b) => (b.blockerId.equals(viewer) ? b.blockedId : b.blockerId)),
  );
}

/** Banned members of these communities, whose posts are hidden there. */
export async function bannedByCommunity(
  communityIds: Types.ObjectId[],
): Promise<Map<string, Types.ObjectId[]>> {
  const rows = communityIds.length
    ? await CommunityMember.find({
        communityId: { $in: communityIds },
        status: "banned",
      })
        .select("communityId userId")
        .lean()
    : [];
  const out = new Map<string, Types.ObjectId[]>();
  for (const r of rows) {
    const key = r.communityId.toString();
    out.set(key, [...(out.get(key) ?? []), r.userId]);
  }
  return out;
}
