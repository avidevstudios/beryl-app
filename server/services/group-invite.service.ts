import { createHash, randomBytes } from "crypto";
import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import {
  Group,
  GroupMember,
  GroupInvite,
  GroupJoinRequest,
  MAX_GROUP_MEMBERS,
  type IGroupInvite,
  type IGroupJoinRequest,
} from "@/models/Group";
import { User } from "@/models/User";
import { getRelationshipState, getRelationshipStates } from "@/server/services/relationship.service";
import {
  getGroupMembership,
  canAddGroupMembers,
  canModerateGroupMembers,
} from "@/server/services/group-permission.service";
import { rateLimiter } from "@/server/lib/rate-limit";
import { publishInboxUpdate } from "@/server/services/realtime/user-topic.service";
import {
  createNotification,
  createNotifications,
  removeJoinRequestNotifications,
} from "@/server/services/notification.service";
import type { GroupDenialReason } from "@/types/group";

/**
 * Phase 12 — group invite links and join approvals.
 *
 * Invite links: one per group. The token is 32 random bytes (base64url);
 * only its SHA-256 hash is stored, so the link is shown once — when it's
 * created or reset. Creating a link (when none is active) follows the
 * group's add-member policy (canAddGroupMembers); replacing an active one
 * (reset) and revoking are admin-only. Every bad token — unknown, revoked,
 * expired, used up, or from someone with a block against the link's
 * creator — gets the same "invalid_link" answer.
 *
 * Join approvals (group.permissions.approveNewMembers): joining by link,
 * or a non-admin adding someone, creates a pending GroupJoinRequest instead
 * of a membership. Admins approve or decline; the requester can cancel.
 * Approval re-checks blocks (approver ↔ requester) and the member cap.
 * There is no ban concept: someone removed from a group can rejoin by link.
 */

export const INVITE_CREATE_RATE_LIMIT = { limit: 10, windowSeconds: 60 * 60 };
export const JOIN_RATE_LIMIT = { limit: 20, windowSeconds: 10 * 60 };
export const INVITE_PREVIEW_RATE_LIMIT = { limit: 60, windowSeconds: 10 * 60 };

export const INVITE_EXPIRY_SECONDS = { "1d": 24 * 60 * 60, "7d": 7 * 24 * 60 * 60, never: null } as const;
export type InviteExpiry = keyof typeof INVITE_EXPIRY_SECONDS;
export const MAX_INVITE_USES = 1000;

/** 32 random bytes as base64url: always 43 characters. */
export const INVITE_TOKEN_REGEX = /^[A-Za-z0-9_-]{43}$/;

function toId(id: string | Types.ObjectId): Types.ObjectId {
  return typeof id === "string" ? new Types.ObjectId(id) : id;
}

export function generateInviteToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashInviteToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

type InviteLike = Pick<IGroupInvite, "expiresAt" | "maxUses" | "useCount">;

export type InviteState = "none" | "active" | "expired" | "used_up";

function inviteState(invite: InviteLike | null, now = new Date()): InviteState {
  if (!invite) return "none";
  if (invite.expiresAt && invite.expiresAt <= now) return "expired";
  if (invite.maxUses !== null && invite.useCount >= invite.maxUses) return "used_up";
  return "active";
}

async function isBlockedEitherWay(a: Types.ObjectId, b: Types.ObjectId): Promise<boolean> {
  if (a.equals(b)) return false;
  const state = await getRelationshipState(a, b);
  return state.isBlockedByViewer || state.isBlockedByTarget;
}

// ---------------------------------------------------------------------------
// Invite link management
// ---------------------------------------------------------------------------

export interface InviteStatusView {
  state: InviteState;
  expiresAt: string | null;
  maxUses: number | null;
  useCount: number;
  createdAt: string | null;
  /** The viewer may create a link when none is active (canAddGroupMembers). */
  canCreate: boolean;
  /** The viewer may reset or revoke (admins). */
  canManage: boolean;
}

function toStatusView(invite: IGroupInvite | null, canCreate: boolean, canManage: boolean): InviteStatusView {
  return {
    state: inviteState(invite),
    expiresAt: invite?.expiresAt?.toISOString() ?? null,
    maxUses: invite?.maxUses ?? null,
    useCount: invite?.useCount ?? 0,
    createdAt: invite?.createdAt?.toISOString() ?? null,
    canCreate,
    canManage,
  };
}

async function inviteRights(gid: Types.ObjectId, uid: Types.ObjectId) {
  const [add, moderate] = await Promise.all([canAddGroupMembers(gid, uid), canModerateGroupMembers(gid, uid)]);
  return { canCreate: add.allowed, canManage: moderate.allowed, denial: add.reason ?? moderate.reason ?? "not_member" };
}

export type InviteStatusResult = { ok: true; invite: InviteStatusView } | { ok: false; reason: GroupDenialReason };

/** The link's settings and usage — never the link itself (only its hash is stored). */
export async function getInviteStatus(
  groupId: string | Types.ObjectId,
  userId: string | Types.ObjectId
): Promise<InviteStatusResult> {
  await connectToDatabase();
  const gid = toId(groupId);
  const rights = await inviteRights(gid, toId(userId));
  if (!rights.canCreate && !rights.canManage) return { ok: false, reason: rights.denial };
  const invite = await GroupInvite.findOne({ groupId: gid }).lean<IGroupInvite>();
  return { ok: true, invite: toStatusView(invite, rights.canCreate, rights.canManage) };
}

export interface CreateInviteInput {
  expiresIn: InviteExpiry;
  /** null = unlimited. */
  maxUses: number | null;
}

export type CreateInviteResult =
  | { ok: true; token: string; invite: InviteStatusView }
  | { ok: false; reason: GroupDenialReason }
  | { ok: false; reason: "rate_limited"; resetAt: Date };

/**
 * Creates the group's link, or resets it (a new token, new settings, the
 * use count back to 0 — the old link stops working at once). Resetting an
 * active link is admin-only.
 */
export async function createInviteLink(
  groupId: string | Types.ObjectId,
  userId: string | Types.ObjectId,
  input: CreateInviteInput
): Promise<CreateInviteResult> {
  await connectToDatabase();
  const gid = toId(groupId);
  const uid = toId(userId);

  const rights = await inviteRights(gid, uid);
  if (!rights.canCreate && !rights.canManage) return { ok: false, reason: rights.denial };

  const existing = await GroupInvite.findOne({ groupId: gid }).lean<IGroupInvite>();
  if (inviteState(existing) === "active" && !rights.canManage) return { ok: false, reason: "insufficient_role" };

  const limit = await rateLimiter.consume(
    `group-invite:${uid}`,
    INVITE_CREATE_RATE_LIMIT.limit,
    INVITE_CREATE_RATE_LIMIT.windowSeconds
  );
  if (!limit.allowed) return { ok: false, reason: "rate_limited", resetAt: limit.resetAt };

  const token = generateInviteToken();
  const now = new Date();
  const seconds = INVITE_EXPIRY_SECONDS[input.expiresIn];
  const invite = await GroupInvite.findOneAndUpdate(
    { groupId: gid },
    {
      $set: {
        tokenHash: hashInviteToken(token),
        createdBy: uid,
        expiresAt: seconds === null ? null : new Date(now.getTime() + seconds * 1000),
        maxUses: input.maxUses,
        useCount: 0,
        createdAt: now,
      },
    },
    { upsert: true, new: true, timestamps: false }
  ).lean<IGroupInvite>();

  return { ok: true, token, invite: toStatusView(invite, rights.canCreate, rights.canManage) };
}

/** Admins only. The link stops working immediately. */
export async function revokeInviteLink(
  groupId: string | Types.ObjectId,
  userId: string | Types.ObjectId
): Promise<{ ok: true } | { ok: false; reason: GroupDenialReason }> {
  const permission = await canModerateGroupMembers(groupId, userId);
  if (!permission.allowed) return { ok: false, reason: permission.reason ?? "not_member" };
  await connectToDatabase();
  await GroupInvite.deleteOne({ groupId: toId(groupId) });
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Using a link
// ---------------------------------------------------------------------------

/** A usable invite for this token and viewer, or null — every failure looks the same to the caller. */
async function resolveInvite(token: string, viewer: Types.ObjectId): Promise<IGroupInvite | null> {
  if (!INVITE_TOKEN_REGEX.test(token)) return null;
  const invite = await GroupInvite.findOne({ tokenHash: hashInviteToken(token) }).lean<IGroupInvite>();
  if (!invite || inviteState(invite) !== "active") return null;
  if (await isBlockedEitherWay(viewer, invite.createdBy)) return null;
  return invite;
}

/** Atomically takes one use, re-checking expiry and the cap at write time. */
async function consumeInviteUse(inviteId: Types.ObjectId): Promise<boolean> {
  const now = new Date();
  const updated = await GroupInvite.findOneAndUpdate(
    {
      _id: inviteId,
      $and: [
        { $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] },
        { $or: [{ maxUses: null }, { $expr: { $lt: ["$useCount", "$maxUses"] } }] },
      ],
    },
    { $inc: { useCount: 1 } },
    { new: true }
  ).lean();
  return Boolean(updated);
}

export interface InvitePreview {
  groupId: string;
  name: string;
  avatarUrl: string | null;
  memberCount: number;
  approvalRequired: boolean;
  viewerStatus: "member" | "pending" | "none";
}

export type InvitePreviewResult =
  | { ok: true; preview: InvitePreview }
  | { ok: false; reason: "invalid_link" }
  | { ok: false; reason: "rate_limited"; resetAt: Date };

/** What /join/[token] shows: name, avatar and member count only — never members or messages. */
export async function getInvitePreview(token: string, userId: string | Types.ObjectId): Promise<InvitePreviewResult> {
  await connectToDatabase();
  const uid = toId(userId);
  const limit = await rateLimiter.consume(
    `group-invite-preview:${uid}`,
    INVITE_PREVIEW_RATE_LIMIT.limit,
    INVITE_PREVIEW_RATE_LIMIT.windowSeconds
  );
  if (!limit.allowed) return { ok: false, reason: "rate_limited", resetAt: limit.resetAt };

  const invite = await resolveInvite(token, uid);
  if (!invite) return { ok: false, reason: "invalid_link" };
  const group = await Group.findById(invite.groupId).select("name avatarUrl memberCount permissions.approveNewMembers").lean();
  if (!group) return { ok: false, reason: "invalid_link" };

  const [membership, pending] = await Promise.all([
    getGroupMembership(group._id, uid),
    GroupJoinRequest.exists({ groupId: group._id, userId: uid }),
  ]);

  return {
    ok: true,
    preview: {
      groupId: group._id.toString(),
      name: group.name,
      avatarUrl: group.avatarUrl ?? null,
      memberCount: group.memberCount,
      approvalRequired: group.permissions.approveNewMembers,
      viewerStatus: membership.isMember ? "member" : pending ? "pending" : "none",
    },
  };
}

/**
 * Reserves a seat (atomic memberCount < cap) and inserts the membership.
 * A duplicate membership (a race with another join/add) gives the seat back.
 */
async function addMemberWithinCap(gid: Types.ObjectId, uid: Types.ObjectId): Promise<"added" | "full" | "already_member"> {
  const reserved = await Group.updateOne({ _id: gid, memberCount: { $lt: MAX_GROUP_MEMBERS } }, { $inc: { memberCount: 1 } });
  if (reserved.modifiedCount === 0) return "full";
  try {
    await GroupMember.create({ groupId: gid, userId: uid, role: "member" });
  } catch (err) {
    await Group.updateOne({ _id: gid }, { $inc: { memberCount: -1 } });
    if ((err as { code?: number }).code === 11000) return "already_member";
    throw err;
  }
  return "added";
}

export type JoinByLinkResult =
  | { ok: true; status: "joined" | "requested"; groupId: string }
  | { ok: false; reason: "invalid_link" | "already_member" | "group_full" }
  | { ok: false; reason: "rate_limited"; resetAt: Date };

export async function joinGroupByLink(token: string, userId: string | Types.ObjectId): Promise<JoinByLinkResult> {
  await connectToDatabase();
  const uid = toId(userId);
  const limit = await rateLimiter.consume(`group-join:${uid}`, JOIN_RATE_LIMIT.limit, JOIN_RATE_LIMIT.windowSeconds);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", resetAt: limit.resetAt };

  const invite = await resolveInvite(token, uid);
  if (!invite) return { ok: false, reason: "invalid_link" };
  const group = await Group.findById(invite.groupId).select("memberCount permissions.approveNewMembers").lean();
  if (!group) return { ok: false, reason: "invalid_link" };
  const gid = group._id;
  const groupId = gid.toString();

  if ((await getGroupMembership(gid, uid)).isMember) return { ok: false, reason: "already_member" };
  if (group.memberCount >= MAX_GROUP_MEMBERS) return { ok: false, reason: "group_full" };

  if (group.permissions.approveNewMembers) {
    // Asking again while a request is pending is a no-op, and doesn't use up the link.
    if (await GroupJoinRequest.exists({ groupId: gid, userId: uid })) return { ok: true, status: "requested", groupId };
    if (!(await consumeInviteUse(invite._id))) return { ok: false, reason: "invalid_link" };
    await createJoinRequest(gid, uid, "link");
    return { ok: true, status: "requested", groupId };
  }

  if (!(await consumeInviteUse(invite._id))) return { ok: false, reason: "invalid_link" };
  const added = await addMemberWithinCap(gid, uid);
  if (added === "full") return { ok: false, reason: "group_full" };
  if (added === "already_member") return { ok: false, reason: "already_member" };

  // A request left over from when approval was on is moot now.
  await clearJoinRequests(gid, [uid]);
  await publishInboxUpdate([uid], { kind: "group", id: groupId, reason: "added" });
  return { ok: true, status: "joined", groupId };
}

// ---------------------------------------------------------------------------
// Join requests
// ---------------------------------------------------------------------------

async function adminIds(gid: Types.ObjectId): Promise<Types.ObjectId[]> {
  const admins = await GroupMember.find({ groupId: gid, role: "admin" }).select("userId").lean();
  return admins.map((a) => a.userId);
}

/** Creates the pending request (once) and tells the admins. Returns false if one was already pending. */
async function createJoinRequest(
  gid: Types.ObjectId,
  uid: Types.ObjectId,
  via: IGroupJoinRequest["via"],
  invitedBy?: Types.ObjectId
): Promise<boolean> {
  try {
    await GroupJoinRequest.create({ groupId: gid, userId: uid, via, ...(invitedBy ? { invitedBy } : {}) });
  } catch (err) {
    if ((err as { code?: number }).code === 11000) return false;
    throw err;
  }
  await createNotifications(await adminIds(gid), { actorId: uid, type: "group_join_request", groupId: gid });
  return true;
}

/**
 * Used by addGroupMembers when a non-admin adds people to a group with
 * approveNewMembers on: each candidate (already block-filtered against the
 * adder) becomes a pending request instead of a member.
 */
export async function requestApprovalForMembers(
  groupId: Types.ObjectId,
  invitedBy: Types.ObjectId,
  candidateIds: Types.ObjectId[]
): Promise<string[]> {
  await connectToDatabase();
  for (const uid of candidateIds) await createJoinRequest(groupId, uid, "member_add", invitedBy);
  return candidateIds.map((id) => id.toString());
}

/** Requests that are moot (the person became a member another way): rows and admin notifications go. */
export async function clearJoinRequests(groupId: Types.ObjectId, userIds: Types.ObjectId[]): Promise<void> {
  if (userIds.length === 0) return;
  await connectToDatabase();
  const result = await GroupJoinRequest.deleteMany({ groupId, userId: { $in: userIds } });
  if (result.deletedCount > 0) await removeJoinRequestNotifications(groupId, userIds);
}

/** A deleted group takes its invite link and pending requests with it (notifications go via removeNotificationsForGroup). */
export async function removeGroupInviteData(groupId: Types.ObjectId): Promise<void> {
  await connectToDatabase();
  await Promise.all([GroupInvite.deleteMany({ groupId }), GroupJoinRequest.deleteMany({ groupId })]);
}

export interface JoinRequestView {
  userId: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  via: "link" | "member_add";
  invitedBy: { userId: string; name: string } | null;
  createdAt: string;
}

export type ListJoinRequestsResult = { ok: true; requests: JoinRequestView[] } | { ok: false; reason: GroupDenialReason };

/** Admins only, oldest first. Requests from people with a block against this admin are left to the other admins. */
export async function listJoinRequests(
  groupId: string | Types.ObjectId,
  userId: string | Types.ObjectId
): Promise<ListJoinRequestsResult> {
  const permission = await canModerateGroupMembers(groupId, userId);
  if (!permission.allowed) return { ok: false, reason: permission.reason ?? "not_member" };

  await connectToDatabase();
  const viewer = toId(userId);
  const requests = await GroupJoinRequest.find({ groupId: toId(groupId) }).sort({ createdAt: 1, _id: 1 }).limit(200).lean();
  if (requests.length === 0) return { ok: true, requests: [] };

  const states = await getRelationshipStates(viewer, requests.map((r) => r.userId));
  const visible = requests.filter((r) => {
    const state = states.get(r.userId.toString());
    return !state || !(state.isBlockedByViewer || state.isBlockedByTarget);
  });

  const userIds = [...visible.map((r) => r.userId), ...visible.flatMap((r) => (r.invitedBy ? [r.invitedBy] : []))];
  const users = await User.find({ _id: { $in: userIds } }).select("name username avatarUrl").lean();
  const byId = new Map(users.map((u) => [u._id.toString(), u]));

  return {
    ok: true,
    requests: visible.flatMap((r) => {
      const user = byId.get(r.userId.toString());
      if (!user) return [];
      const inviter = r.invitedBy ? byId.get(r.invitedBy.toString()) : undefined;
      return [
        {
          userId: user._id.toString(),
          name: user.name,
          username: user.username,
          avatarUrl: user.avatarUrl ?? null,
          via: r.via,
          invitedBy: inviter ? { userId: inviter._id.toString(), name: inviter.name } : null,
          createdAt: r.createdAt.toISOString(),
        },
      ];
    }),
  };
}

export type ReviewJoinRequestResult =
  | { ok: true }
  | { ok: false; reason: GroupDenialReason | "group_full" };

export async function approveJoinRequest(
  groupId: string | Types.ObjectId,
  adminId: string | Types.ObjectId,
  requesterId: string | Types.ObjectId
): Promise<ReviewJoinRequestResult> {
  const permission = await canModerateGroupMembers(groupId, adminId);
  if (!permission.allowed) return { ok: false, reason: permission.reason ?? "not_member" };

  await connectToDatabase();
  const gid = toId(groupId);
  const admin = toId(adminId);
  const uid = toId(requesterId);

  const request = await GroupJoinRequest.findOne({ groupId: gid, userId: uid }).lean();
  if (!request) return { ok: false, reason: "not_found" };
  if (await isBlockedEitherWay(admin, uid)) return { ok: false, reason: "blocked" };
  if ((await getGroupMembership(gid, uid)).isMember) {
    await clearJoinRequests(gid, [uid]);
    return { ok: false, reason: "already_member" };
  }

  const added = await addMemberWithinCap(gid, uid);
  if (added === "full") return { ok: false, reason: "group_full" };

  await clearJoinRequests(gid, [uid]);
  if (added === "already_member") return { ok: false, reason: "already_member" };

  await publishInboxUpdate([uid], { kind: "group", id: gid.toString(), reason: "added" });
  if (request.via === "member_add") {
    // They didn't ask — someone added them; once approved it reads as "added you to {group}".
    await createNotification({ recipientId: uid, actorId: request.invitedBy ?? admin, type: "group_added", groupId: gid });
  } else {
    await createNotification({ recipientId: uid, actorId: admin, type: "group_join_approved", groupId: gid });
  }
  return { ok: true };
}

/** Silent: the requester isn't notified. */
export async function declineJoinRequest(
  groupId: string | Types.ObjectId,
  adminId: string | Types.ObjectId,
  requesterId: string | Types.ObjectId
): Promise<ReviewJoinRequestResult> {
  const permission = await canModerateGroupMembers(groupId, adminId);
  if (!permission.allowed) return { ok: false, reason: permission.reason ?? "not_member" };

  await connectToDatabase();
  const gid = toId(groupId);
  const uid = toId(requesterId);
  const result = await GroupJoinRequest.deleteOne({ groupId: gid, userId: uid });
  if (result.deletedCount === 0) return { ok: false, reason: "not_found" };
  await removeJoinRequestNotifications(gid, [uid]);
  return { ok: true };
}

/** The requester withdraws their own pending request. */
export async function cancelJoinRequest(
  groupId: string | Types.ObjectId,
  userId: string | Types.ObjectId
): Promise<{ ok: true } | { ok: false; reason: "not_found" }> {
  await connectToDatabase();
  const gid = toId(groupId);
  const uid = toId(userId);
  const result = await GroupJoinRequest.deleteOne({ groupId: gid, userId: uid });
  if (result.deletedCount === 0) return { ok: false, reason: "not_found" };
  await removeJoinRequestNotifications(gid, [uid]);
  return { ok: true };
}
