import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Group, GroupMember } from "@/models/Group";
import { allowGroup, denyGroup, type GroupPermissionResult } from "@/types/group";

function toId(id: string | Types.ObjectId): Types.ObjectId {
  return typeof id === "string" ? new Types.ObjectId(id) : id;
}

export interface GroupMembership {
  isMember: boolean;
  role: "admin" | "member" | null;
  isCreator: boolean;
}

/**
 * The single source of truth for "what is userId's relationship to this
 * group" — every function below is built on this, the same way every
 * relationship.service.ts function is built on getRelationshipState.
 * Nothing else in the codebase should query GroupMember directly to
 * answer a permission question.
 */
export async function getGroupMembership(
  groupId: string | Types.ObjectId,
  userId: string | Types.ObjectId
): Promise<GroupMembership> {
  await connectToDatabase();
  const gid = toId(groupId);
  const uid = toId(userId);

  const [group, member] = await Promise.all([
    Group.findById(gid).select("createdBy").lean(),
    GroupMember.findOne({ groupId: gid, userId: uid }).select("role").lean(),
  ]);

  return {
    isMember: Boolean(member),
    role: member?.role ?? null,
    isCreator: Boolean(group && group.createdBy.equals(uid)),
  };
}

/** Batch version — same rationale as relationship.service.ts's getRelationshipStates: rendering a member list must not issue one query per row. */
export async function getGroupMembershipsForUsers(
  groupId: string | Types.ObjectId,
  userIds: (string | Types.ObjectId)[]
): Promise<Map<string, GroupMembership>> {
  await connectToDatabase();
  const gid = toId(groupId);
  const uniqueIds = Array.from(new Set(userIds.map((id) => toId(id).toString()))).map((s) => new Types.ObjectId(s));

  const result = new Map<string, GroupMembership>();
  if (uniqueIds.length === 0) return result;

  const [group, members] = await Promise.all([
    Group.findById(gid).select("createdBy").lean(),
    GroupMember.find({ groupId: gid, userId: { $in: uniqueIds } }).select("userId role").lean(),
  ]);

  const memberByUserId = new Map(members.map((m) => [m.userId.toString(), m]));

  for (const id of uniqueIds) {
    const key = id.toString();
    const member = memberByUserId.get(key);
    result.set(key, {
      isMember: Boolean(member),
      role: member?.role ?? null,
      isCreator: Boolean(group && group.createdBy.equals(id)),
    });
  }

  return result;
}

function requireMembership(membership: GroupMembership): GroupPermissionResult | null {
  if (!membership.isMember) return denyGroup("not_member");
  return null;
}

export async function canSendGroupMessage(
  groupId: string | Types.ObjectId,
  userId: string | Types.ObjectId
): Promise<GroupPermissionResult> {
  await connectToDatabase();
  const [group, membership] = await Promise.all([
    Group.findById(toId(groupId)).select("permissions.whoCanSendMessages").lean(),
    getGroupMembership(groupId, userId),
  ]);
  const notMember = requireMembership(membership);
  if (notMember) return notMember;
  if (!group) return denyGroup("not_found");

  if (group.permissions.whoCanSendMessages === "admins" && membership.role !== "admin") {
    return denyGroup("insufficient_role");
  }
  return allowGroup();
}

export async function canChangeGroupInfo(
  groupId: string | Types.ObjectId,
  userId: string | Types.ObjectId
): Promise<GroupPermissionResult> {
  await connectToDatabase();
  const [group, membership] = await Promise.all([
    Group.findById(toId(groupId)).select("permissions.whoCanChangeInfo").lean(),
    getGroupMembership(groupId, userId),
  ]);
  const notMember = requireMembership(membership);
  if (notMember) return notMember;
  if (!group) return denyGroup("not_found");

  if (group.permissions.whoCanChangeInfo === "admins" && membership.role !== "admin") {
    return denyGroup("insufficient_role");
  }
  return allowGroup();
}

/**
 * Phase 8 — changing the group's POLICIES (who can send / change info /
 * add members, approve new members) is admin-only, regardless of
 * whoCanChangeInfo. Otherwise, under whoCanChangeInfo "all", any plain
 * member could flip whoCanSendMessages back to "all" and undo an admin's
 * decision. Name/description/avatar stay governed by canChangeGroupInfo.
 */
export async function canChangeGroupSettings(
  groupId: string | Types.ObjectId,
  userId: string | Types.ObjectId
): Promise<GroupPermissionResult> {
  const membership = await getGroupMembership(groupId, userId);
  const notMember = requireMembership(membership);
  if (notMember) return notMember;
  if (membership.role !== "admin") return denyGroup("insufficient_role");
  return allowGroup();
}

export async function canAddGroupMembers(
  groupId: string | Types.ObjectId,
  userId: string | Types.ObjectId
): Promise<GroupPermissionResult> {
  await connectToDatabase();
  const [group, membership] = await Promise.all([
    Group.findById(toId(groupId)).select("permissions.whoCanAddMembers").lean(),
    getGroupMembership(groupId, userId),
  ]);
  const notMember = requireMembership(membership);
  if (notMember) return notMember;
  if (!group) return denyGroup("not_found");

  if (group.permissions.whoCanAddMembers === "admins" && membership.role !== "admin") {
    return denyGroup("insufficient_role");
  }
  return allowGroup();
}

/**
 * An admin can remove a plain member. Removing another ADMIN requires
 * being the group's creator — this stops a group from being taken over
 * by admins removing each other. Anyone can always remove themselves
 * (that's "leave", handled by group.service.ts's leaveGroup — leaving
 * never needs authorization, so it doesn't call this function at all).
 */
export async function canRemoveGroupMember(
  groupId: string | Types.ObjectId,
  actingUserId: string | Types.ObjectId,
  targetUserId: string | Types.ObjectId
): Promise<GroupPermissionResult> {
  const actorId = toId(actingUserId);
  const targetId = toId(targetUserId);
  if (actorId.equals(targetId)) return denyGroup("self");

  await connectToDatabase();
  const [actorMembership, targetMembership] = await Promise.all([
    getGroupMembership(groupId, actorId),
    getGroupMembership(groupId, targetId),
  ]);

  const notMember = requireMembership(actorMembership);
  if (notMember) return notMember;
  if (!targetMembership.isMember) return denyGroup("not_found");

  if (actorMembership.role !== "admin") return denyGroup("insufficient_role");
  if (targetMembership.role === "admin" && !actorMembership.isCreator) return denyGroup("insufficient_role");

  return allowGroup();
}

export async function canPromoteOrDemoteMember(
  groupId: string | Types.ObjectId,
  actingUserId: string | Types.ObjectId,
  targetUserId: string | Types.ObjectId
): Promise<GroupPermissionResult> {
  const actorId = toId(actingUserId);
  const targetId = toId(targetUserId);
  if (actorId.equals(targetId)) return denyGroup("self");

  const [actorMembership, targetMembership] = await Promise.all([
    getGroupMembership(groupId, actorId),
    getGroupMembership(groupId, targetId),
  ]);

  const notMember = requireMembership(actorMembership);
  if (notMember) return notMember;
  if (!targetMembership.isMember) return denyGroup("not_found");
  if (actorMembership.role !== "admin") return denyGroup("insufficient_role");

  return allowGroup();
}

export async function canDeleteGroup(
  groupId: string | Types.ObjectId,
  userId: string | Types.ObjectId
): Promise<GroupPermissionResult> {
  const membership = await getGroupMembership(groupId, userId);
  if (!membership.isCreator) return denyGroup("insufficient_role");
  return allowGroup();
}

/**
 * Phase 12 — membership moderation: resetting/revoking the invite link and
 * reviewing join requests. Admins only, whatever whoCanAddMembers says
 * (creating a link when none is active follows canAddGroupMembers).
 */
export async function canModerateGroupMembers(
  groupId: string | Types.ObjectId,
  userId: string | Types.ObjectId
): Promise<GroupPermissionResult> {
  const membership = await getGroupMembership(groupId, userId);
  const notMember = requireMembership(membership);
  if (notMember) return notMember;
  if (membership.role !== "admin") return denyGroup("insufficient_role");
  return allowGroup();
}
