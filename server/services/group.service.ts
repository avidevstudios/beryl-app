import { Types, type FilterQuery } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Group, GroupMember, MAX_GROUP_MEMBERS, type IGroup } from "@/models/Group";
import { Message } from "@/models/Message";
import { User } from "@/models/User";
import { getRelationshipStates } from "@/server/services/relationship.service";
import {
  getGroupMembership,
  canChangeGroupInfo,
  canChangeGroupSettings,
  canAddGroupMembers,
  canRemoveGroupMember,
  canPromoteOrDemoteMember,
  canDeleteGroup,
} from "@/server/services/group-permission.service";
import { encodeCursor, decodeCursor, cursorFilter } from "@/server/lib/cursor-pagination";
import { verifyUploadedAsset } from "@/server/services/media.service";
import { deliverLatestUnread } from "@/server/services/message-common.service";
import { publishInboxUpdate } from "@/server/services/realtime/user-topic.service";
import {
  createNotifications,
  createNotification,
  removeGroupNotifications,
  removeNotificationsForGroup,
} from "@/server/services/notification.service";
import {
  requestApprovalForMembers,
  clearJoinRequests,
  removeGroupInviteData,
} from "@/server/services/group-invite.service";
import { dropUserFromGroupCall, endGroupCallForDeletedGroup } from "@/server/services/group-call.service";
import { allowGroup, denyGroup, type GroupPermissionResult, type GroupDenialReason } from "@/types/group";
import type { MediaRejectionReason, UploadedAssetRef } from "@/types/media";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

function toId(id: string | Types.ObjectId): Types.ObjectId {
  return typeof id === "string" ? new Types.ObjectId(id) : id;
}

function clampLimit(limit: number | undefined): number {
  if (!limit || limit <= 0) return DEFAULT_LIMIT;
  return Math.min(limit, MAX_LIMIT);
}

interface BlockRejection {
  userId: string;
  reason: "blocked";
}

/** Shared block-filtering logic for both createGroup and addGroupMembers — one candidate set, one batched relationship lookup, never a per-candidate round-trip. */
async function filterOutBlockedCandidates(
  actingUserId: Types.ObjectId,
  candidateIds: Types.ObjectId[]
): Promise<{ addable: Types.ObjectId[]; rejected: BlockRejection[] }> {
  if (candidateIds.length === 0) return { addable: [], rejected: [] };
  const states = await getRelationshipStates(actingUserId, candidateIds);
  const addable: Types.ObjectId[] = [];
  const rejected: BlockRejection[] = [];
  for (const id of candidateIds) {
    const key = id.toString();
    const state = states.get(key);
    if (state && (state.isBlockedByViewer || state.isBlockedByTarget)) {
      rejected.push({ userId: key, reason: "blocked" });
    } else {
      addable.push(id);
    }
  }
  return { addable, rejected };
}

export interface CreateGroupInput {
  name: string;
  description?: string;
  avatarUrl?: string;
  memberIds: (string | Types.ObjectId)[];
}

export type CreateGroupResult =
  | { ok: true; groupId: string; addedMemberIds: string[]; rejectedMemberIds: BlockRejection[] }
  | { ok: false; reason: "member_cap_reached" };

/**
 * Creates a group with the creator as its sole admin, plus any initial
 * members who pass the same block check addGroupMembers applies later —
 * creating a group WITH members is really "create, then add", so the
 * rule is identical at both points, not a separate weaker check.
 */
export async function createGroup(
  creatorId: string | Types.ObjectId,
  input: CreateGroupInput
): Promise<CreateGroupResult> {
  await connectToDatabase();
  const creator = toId(creatorId);

  const uniqueCandidateIds = Array.from(
    new Map(
      input.memberIds
        .map((id) => toId(id))
        .filter((id) => !id.equals(creator))
        .map((id) => [id.toString(), id])
    ).values()
  );

  if (1 + uniqueCandidateIds.length > MAX_GROUP_MEMBERS) {
    return { ok: false, reason: "member_cap_reached" };
  }

  const { addable, rejected } = await filterOutBlockedCandidates(creator, uniqueCandidateIds);

  const group = await Group.create({
    name: input.name,
    description: input.description,
    avatarUrl: input.avatarUrl,
    createdBy: creator,
    memberCount: 1 + addable.length,
  });

  await GroupMember.insertMany([
    { groupId: group._id, userId: creator, role: "admin" },
    ...addable.map((id) => ({ groupId: group._id, userId: id, role: "member" as const })),
  ]);

  // Phase 11: the group appears in everyone's list live; added members get a notification.
  await publishInboxUpdate([creator, ...addable], { kind: "group", id: group._id.toString(), reason: "added" });
  await createNotifications(addable, { actorId: creator, type: "group_added", groupId: group._id });

  return {
    ok: true,
    groupId: group._id.toString(),
    addedMemberIds: addable.map((id) => id.toString()),
    rejectedMemberIds: rejected,
  };
}

/** Returns the group only if userId is actually a member — never trust a groupId from a URL without this check. */
export async function getGroupIfMember(
  groupId: string | Types.ObjectId,
  userId: string | Types.ObjectId
): Promise<IGroup | null> {
  await connectToDatabase();
  if (!Types.ObjectId.isValid(groupId.toString())) return null;
  const membership = await getGroupMembership(groupId, userId);
  if (!membership.isMember) return null;
  return Group.findById(toId(groupId));
}

export interface GroupInfoView {
  groupId: string;
  name: string;
  description: string | null;
  avatarUrl: string | null;
  memberCount: number;
  permissions: IGroup["permissions"];
  viewerRole: "admin" | "member";
  isCreator: boolean;
  canSendMessages: boolean;
  canChangeInfo: boolean;
  canAddMembers: boolean;
  createdAt: string;
}

export type GetGroupInfoResult = { ok: true; info: GroupInfoView } | { ok: false; reason: "not_member" };

export async function getGroupInfo(
  groupId: string | Types.ObjectId,
  viewerId: string | Types.ObjectId
): Promise<GetGroupInfoResult> {
  await connectToDatabase();
  const membership = await getGroupMembership(groupId, viewerId);
  if (!membership.isMember || !membership.role) return { ok: false, reason: "not_member" };

  const group = await Group.findById(toId(groupId));
  if (!group) return { ok: false, reason: "not_member" };

  return {
    ok: true,
    info: {
      groupId: group._id.toString(),
      name: group.name,
      description: group.description ?? null,
      avatarUrl: group.avatarUrl ?? null,
      memberCount: group.memberCount,
      permissions: group.permissions,
      viewerRole: membership.role,
      isCreator: membership.isCreator,
      canSendMessages:
        // Mirrors canSendGroupMessage's decision (group-permission.service.ts)
        // exactly — computed inline instead of calling it, since this
        // function already has both permissions and role in hand and
        // calling out would mean a redundant DB round-trip. If that
        // function's rule ever changes, this line must change with it.
        group.permissions.whoCanSendMessages === "all" || membership.role === "admin",
      // Same inline-mirror reasoning as canSendMessages above, for
      // canChangeGroupInfo. UI hint only — updateGroupInfo and
      // updateGroupAvatar re-check the real permission server-side.
      canChangeInfo: group.permissions.whoCanChangeInfo === "all" || membership.role === "admin",
      // Mirrors canAddGroupMembers, same inline-mirror reasoning as above.
      canAddMembers: group.permissions.whoCanAddMembers === "all" || membership.role === "admin",
      createdAt: group.createdAt.toISOString(),
    },
  };
}

export interface UpdateGroupInput {
  name?: string;
  description?: string;
  avatarUrl?: string;
  permissions?: Partial<IGroup["permissions"]>;
}

export async function updateGroupInfo(
  groupId: string | Types.ObjectId,
  userId: string | Types.ObjectId,
  input: UpdateGroupInput
): Promise<GroupPermissionResult> {
  const permission = await canChangeGroupInfo(groupId, userId);
  if (!permission.allowed) return permission;

  if (input.permissions && Object.values(input.permissions).some((v) => v !== undefined)) {
    const settingsPermission = await canChangeGroupSettings(groupId, userId);
    if (!settingsPermission.allowed) return settingsPermission;
  }

  await connectToDatabase();
  const update: Record<string, unknown> = {};
  if (input.name !== undefined) update.name = input.name;
  if (input.description !== undefined) update.description = input.description;
  if (input.avatarUrl !== undefined) update.avatarUrl = input.avatarUrl;
  if (input.permissions) {
    for (const [key, value] of Object.entries(input.permissions)) {
      if (value !== undefined) update[`permissions.${key}`] = value;
    }
  }
  if (Object.keys(update).length > 0) {
    await Group.updateOne({ _id: toId(groupId) }, { $set: update });
  }
  return allowGroup();
}

export type UpdateGroupAvatarResult =
  | { ok: true; avatarUrl: string }
  | { ok: false; reason: GroupDenialReason }
  | { ok: false; reason: "invalid_attachment"; attachmentReason: MediaRejectionReason };

/**
 * Phase 7 group avatar: authorized by the SAME canChangeGroupInfo check as
 * any other info edit (no separate avatar permission), checked before the
 * Cloudinary verification call. Only the verified secure_url from
 * Cloudinary is persisted — never a client-supplied URL.
 */
export async function updateGroupAvatar(
  groupId: string | Types.ObjectId,
  userId: string | Types.ObjectId,
  asset: UploadedAssetRef
): Promise<UpdateGroupAvatarResult> {
  const permission = await canChangeGroupInfo(groupId, userId);
  if (!permission.allowed) return { ok: false, reason: permission.reason ?? "not_member" };

  const verified = await verifyUploadedAsset(asset, { purpose: "group_avatar", targetId: groupId, uploaderId: userId });
  if (!verified.ok) return { ok: false, reason: "invalid_attachment", attachmentReason: verified.reason };

  await connectToDatabase();
  await Group.updateOne({ _id: toId(groupId) }, { $set: { avatarUrl: verified.attachment.url } });
  return { ok: true, avatarUrl: verified.attachment.url };
}

export interface AddMembersOk {
  ok: true;
  addedMemberIds: string[];
  /** Phase 12 — sent for admin approval instead of added (approveNewMembers on, non-admin adder). */
  requestedMemberIds: string[];
  rejectedMemberIds: (BlockRejection | { userId: string; reason: "already_member" })[];
}
export type AddGroupMembersResult = AddMembersOk | { ok: false; reason: GroupDenialReason };

export async function addGroupMembers(
  groupId: string | Types.ObjectId,
  actingUserId: string | Types.ObjectId,
  candidateIds: (string | Types.ObjectId)[]
): Promise<AddGroupMembersResult> {
  const permission = await canAddGroupMembers(groupId, actingUserId);
  if (!permission.allowed) return { ok: false, reason: permission.reason ?? "not_member" };

  await connectToDatabase();
  const gid = toId(groupId);
  const acting = toId(actingUserId);

  const existingMembers = await GroupMember.find({ groupId: gid }).select("userId").lean();
  const existingIds = new Set(existingMembers.map((m) => m.userId.toString()));

  const uniqueCandidates = Array.from(
    new Map(candidateIds.map((id) => toId(id)).map((id) => [id.toString(), id])).values()
  );

  const newCandidates = uniqueCandidates.filter((id) => !existingIds.has(id.toString()));
  const alreadyMemberRejections = uniqueCandidates
    .filter((id) => existingIds.has(id.toString()))
    .map((id) => ({ userId: id.toString(), reason: "already_member" as const }));

  if (existingIds.size + newCandidates.length > MAX_GROUP_MEMBERS) {
    return { ok: false, reason: "member_cap_reached" };
  }

  const { addable, rejected: blockedRejections } = await filterOutBlockedCandidates(acting, newCandidates);

  // Phase 12: with "approve new members" on, a non-admin's adds become join requests; an admin's go straight in.
  const [group, membership] = await Promise.all([
    Group.findById(gid).select("permissions.approveNewMembers").lean(),
    getGroupMembership(gid, acting),
  ]);
  if (group?.permissions.approveNewMembers && membership.role !== "admin") {
    return {
      ok: true,
      addedMemberIds: [],
      requestedMemberIds: await requestApprovalForMembers(gid, acting, addable),
      rejectedMemberIds: [...alreadyMemberRejections, ...blockedRejections],
    };
  }

  if (addable.length > 0) {
    await Promise.all([
      GroupMember.insertMany(addable.map((id) => ({ groupId: gid, userId: id, role: "member" as const }))),
      Group.updateOne({ _id: gid }, { $inc: { memberCount: addable.length } }),
    ]);
    await publishInboxUpdate(addable, { kind: "group", id: gid.toString(), reason: "added" });
    await createNotifications(addable, { actorId: acting, type: "group_added", groupId: gid });
    await clearJoinRequests(gid, addable);
  }

  return {
    ok: true,
    addedMemberIds: addable.map((id) => id.toString()),
    requestedMemberIds: [],
    rejectedMemberIds: [...alreadyMemberRejections, ...blockedRejections],
  };
}

export async function removeGroupMember(
  groupId: string | Types.ObjectId,
  actingUserId: string | Types.ObjectId,
  targetUserId: string | Types.ObjectId
): Promise<GroupPermissionResult> {
  const permission = await canRemoveGroupMember(groupId, actingUserId, targetUserId);
  if (!permission.allowed) return permission;

  await connectToDatabase();
  const gid = toId(groupId);
  const target = toId(targetUserId);

  // Only the request that actually removed the membership changes the count (two admins removing the
  // same member at once, or a double click, can't take memberCount down twice).
  const removed = await GroupMember.deleteOne({ groupId: gid, userId: target });
  if (removed.deletedCount === 0) return denyGroup("not_found");
  await Group.updateOne({ _id: gid }, { $inc: { memberCount: -1 } });
  // Phase 11: the group leaves the removed member's list live, and its added/admin notifications go.
  await publishInboxUpdate([target], { kind: "group", id: gid.toString(), reason: "removed" });
  await removeGroupNotifications(gid, [target]);
  // Phase 12c: out of the group → out of its call, at once.
  await dropUserFromGroupCall(gid, target);

  return allowGroup();
}

export type LeaveGroupResult = { ok: true; groupDeleted: boolean } | { ok: false; reason: "not_member" };

/**
 * Leaving is self-removal — always allowed, no permission check needed
 * (you never need authorization to remove yourself). Two edge cases
 * handled explicitly rather than left to silently misbehave:
 * - The last member leaving deletes the group and its messages (an
 *   orphaned, memberless group serves no purpose).
 * - An admin leaving with no admins left promotes the longest-standing
 *   remaining member, so the group is never stuck adminless (which would
 *   freeze it under an "admins" info/add-member policy).
 */
export async function leaveGroup(
  groupId: string | Types.ObjectId,
  userId: string | Types.ObjectId
): Promise<LeaveGroupResult> {
  await connectToDatabase();
  const gid = toId(groupId);
  const uid = toId(userId);

  const membership = await getGroupMembership(gid, uid);
  if (!membership.isMember) return { ok: false, reason: "not_member" };

  // A second, simultaneous leave finds nothing to delete and stops here (no double count change).
  const left = await GroupMember.deleteOne({ groupId: gid, userId: uid });
  if (left.deletedCount === 0) return { ok: false, reason: "not_member" };
  await publishInboxUpdate([uid], { kind: "group", id: gid.toString(), reason: "removed" });
  await removeGroupNotifications(gid, [uid]);
  await dropUserFromGroupCall(gid, uid);

  const remainingCount = await GroupMember.countDocuments({ groupId: gid });

  if (remainingCount === 0) {
    await Promise.all([Group.deleteOne({ _id: gid }), Message.deleteMany({ groupId: gid })]);
    await removeNotificationsForGroup(gid);
    await removeGroupInviteData(gid);
    await endGroupCallForDeletedGroup(gid, [uid]);
    return { ok: true, groupDeleted: true };
  }

  await Group.updateOne({ _id: gid }, { $inc: { memberCount: -1 } });

  if (membership.role === "admin") {
    const remainingAdminCount = await GroupMember.countDocuments({ groupId: gid, role: "admin" });
    if (remainingAdminCount === 0) {
      const longestStanding = await GroupMember.findOne({ groupId: gid }).sort({ joinedAt: 1 });
      if (longestStanding) {
        await GroupMember.updateOne({ _id: longestStanding._id }, { $set: { role: "admin" } });
      }
    }
  }

  return { ok: true, groupDeleted: false };
}

export async function promoteToAdmin(
  groupId: string | Types.ObjectId,
  actingUserId: string | Types.ObjectId,
  targetUserId: string | Types.ObjectId
): Promise<GroupPermissionResult> {
  const permission = await canPromoteOrDemoteMember(groupId, actingUserId, targetUserId);
  if (!permission.allowed) return permission;

  await connectToDatabase();
  const gid = toId(groupId);
  await GroupMember.updateOne({ groupId: gid, userId: toId(targetUserId) }, { $set: { role: "admin" } });
  await createNotification({ recipientId: targetUserId, actorId: actingUserId, type: "group_admin", groupId: gid });
  return allowGroup();
}

export async function demoteAdmin(
  groupId: string | Types.ObjectId,
  actingUserId: string | Types.ObjectId,
  targetUserId: string | Types.ObjectId
): Promise<GroupPermissionResult> {
  const permission = await canPromoteOrDemoteMember(groupId, actingUserId, targetUserId);
  if (!permission.allowed) return permission;

  // No "don't demote the last admin" check here, deliberately: it would
  // be unreachable dead code. canPromoteOrDemoteMember already requires
  // the ACTOR to currently be an admin and denies acting on yourself —
  // so if there's only one admin, the only person who could pass that
  // gate is the target themselves, which self-denial already blocks
  // first. The scenario this would guard against (the sole admin
  // disappearing) only actually happens via leaveGroup, which handles it
  // with auto-promotion — see that function's comment.
  await connectToDatabase();
  const gid = toId(groupId);
  const target = toId(targetUserId);

  await GroupMember.updateOne({ groupId: gid, userId: target }, { $set: { role: "member" } });
  await removeGroupNotifications(gid, [target], ["group_admin", "group_join_request"]);
  return allowGroup();
}

export async function deleteGroup(
  groupId: string | Types.ObjectId,
  userId: string | Types.ObjectId
): Promise<GroupPermissionResult> {
  const permission = await canDeleteGroup(groupId, userId);
  if (!permission.allowed) return permission;

  await connectToDatabase();
  const gid = toId(groupId);
  const members = await GroupMember.find({ groupId: gid }).select("userId").lean();
  await Promise.all([
    Group.deleteOne({ _id: gid }),
    GroupMember.deleteMany({ groupId: gid }),
    Message.deleteMany({ groupId: gid }),
  ]);
  await removeNotificationsForGroup(gid);
  await removeGroupInviteData(gid);
  await endGroupCallForDeletedGroup(
    gid,
    members.map((m) => m.userId)
  );
  await publishInboxUpdate(
    members.map((m) => m.userId),
    { kind: "group", id: gid.toString(), reason: "removed" }
  );
  return allowGroup();
}

export interface GroupMemberView {
  userId: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  role: "admin" | "member";
  isSelf: boolean;
  joinedAt: string;
}

export type GetGroupMembersResult = { ok: true; members: GroupMemberView[] } | { ok: false; reason: "not_member" };

/** Full member list, not paginated — groups are capped at MAX_GROUP_MEMBERS and conventionally shown in full, unlike followers/following (Phase 4), which can run far larger. */
export async function getGroupMembersList(
  groupId: string | Types.ObjectId,
  viewerId: string | Types.ObjectId
): Promise<GetGroupMembersResult> {
  await connectToDatabase();
  const gid = toId(groupId);
  const viewer = toId(viewerId);

  const viewerMembership = await getGroupMembership(gid, viewer);
  if (!viewerMembership.isMember) return { ok: false, reason: "not_member" };

  const members = await GroupMember.find({ groupId: gid }).sort({ joinedAt: 1 }).lean();
  const userIds = members.map((m) => m.userId);
  const users = await User.find({ _id: { $in: userIds } }).select("name username avatarUrl").lean();
  const userById = new Map(users.map((u) => [u._id.toString(), u]));

  const items: GroupMemberView[] = [];
  for (const m of members) {
    const key = m.userId.toString();
    const user = userById.get(key);
    if (!user) continue; // guards against a GroupMember row pointing at a deleted account
    items.push({
      userId: key,
      name: user.name,
      username: user.username,
      avatarUrl: user.avatarUrl ?? null,
      role: m.role,
      isSelf: m.userId.equals(viewer),
      joinedAt: m.joinedAt.toISOString(),
    });
  }

  return { ok: true, members: items };
}

export interface GroupListItemView {
  groupId: string;
  name: string;
  avatarUrl: string | null;
  memberCount: number;
  lastMessage: {
    text: string | null;
    type: string;
    senderId: string;
    createdAt: string;
    isMine: boolean;
    /** Phase 10 — deleted for everyone; text is null. */
    isDeleted: boolean;
  } | null;
  unreadCount: number;
  /** Phase 11 — the viewer muted this group. */
  isMuted: boolean;
  updatedAt: string;
}

export interface GroupListPage {
  items: GroupListItemView[];
  nextCursor: string | null;
}

/**
 * The user's group list, most-recently-active first — same recency
 * signal (Group.updatedAt, bumped on every new message) as the private
 * chat list. GroupMember doesn't track group-level activity itself, so
 * this fetches the user's memberships first (bounded — nobody's in
 * thousands of groups), then paginates on the Group side by updatedAt.
 */
export async function getUserGroupList(
  userId: string | Types.ObjectId,
  options?: {
    cursor?: string | null;
    limit?: number;
    /** Phase 11 — only groups with unread messages for this user. */
    onlyUnread?: boolean;
    /** Phase 11 — case-insensitive group-name filter (already regex-escaped by the caller). */
    namePattern?: RegExp;
  }
): Promise<GroupListPage> {
  await connectToDatabase();
  const uid = toId(userId);
  const take = clampLimit(options?.limit);

  const memberships = await GroupMember.find({ userId: uid, ...(options?.onlyUnread ? { unreadCount: { $gt: 0 } } : {}) })
    .select("groupId unreadCount mutedUntil")
    .lean();
  if (memberships.length === 0) return { items: [], nextCursor: null };

  const groupIds = memberships.map((m) => m.groupId);
  const unreadByGroupId = new Map(memberships.map((m) => [m.groupId.toString(), m.unreadCount]));
  const now = Date.now();
  const mutedGroupIds = new Set(
    memberships.filter((m) => m.mutedUntil && m.mutedUntil.getTime() > now).map((m) => m.groupId.toString())
  );

  const filter: Record<string, unknown> = { _id: { $in: groupIds } };
  if (options?.namePattern) filter.name = options.namePattern;
  if (options?.cursor) {
    const decoded = decodeCursor(options.cursor);
    if (decoded) Object.assign(filter, cursorFilter(decoded, "updatedAt"));
  }

  const groups = await Group.find(filter as unknown as FilterQuery<IGroup>)
    .sort({ updatedAt: -1, _id: -1 })
    .limit(take + 1)
    .lean();

  const hasMore = groups.length > take;
  const pageGroups = hasMore ? groups.slice(0, take) : groups;

  const items: GroupListItemView[] = pageGroups.map((group) => ({
    groupId: group._id.toString(),
    name: group.name,
    avatarUrl: group.avatarUrl ?? null,
    memberCount: group.memberCount,
    lastMessage: group.lastMessage
      ? {
          text: group.lastMessage.text ?? null,
          type: group.lastMessage.type,
          senderId: group.lastMessage.senderId.toString(),
          createdAt: group.lastMessage.createdAt.toISOString(),
          isMine: group.lastMessage.senderId.equals(uid),
          isDeleted: Boolean(group.lastMessage.deleted),
        }
      : null,
    unreadCount: unreadByGroupId.get(group._id.toString()) ?? 0,
    isMuted: mutedGroupIds.has(group._id.toString()),
    updatedAt: group.updatedAt.toISOString(),
  }));

  // Phase 10: same list-delivery rule as the private chat list.
  await Promise.all(
    items.map((item) =>
      deliverLatestUnread({ kind: "group", id: new Types.ObjectId(item.groupId) }, uid, item.unreadCount)
    )
  );

  const lastGroup = pageGroups[pageGroups.length - 1];
  const nextCursor = hasMore && lastGroup ? encodeCursor(lastGroup.updatedAt, lastGroup._id) : null;

  return { items, nextCursor };
}
