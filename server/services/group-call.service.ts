import { Types, type FilterQuery } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Call, CallLine, GroupCallLock, type ICall, type IGroupCallParticipant } from "@/models/Misc";
import { Group, GroupMember } from "@/models/Group";
import { getRelationshipStates } from "@/server/services/relationship.service";
import { canSendGroupMessage, getGroupMembership } from "@/server/services/group-permission.service";
import { rateLimiter } from "@/server/lib/rate-limit";
import { realtimeProvider } from "@/server/services/realtime/realtime-provider";
import { userTopic } from "@/server/services/realtime/user-topic.service";
import { createNotifications } from "@/server/services/notification.service";
import {
  CALL_START_RATE_LIMIT,
  CALL_SIGNAL_RATE_LIMIT,
  CALL_STALE_SECONDS,
  RING_TIMEOUT_SECONDS,
  expireStaleCalls,
  reserveLine,
  peersById,
  viewFor,
  iceServersFor,
  getCall,
  endCall,
  declineCall,
  heartbeatCall,
  relaySignal,
  getIceServers,
  type CallPeer,
  type CallSignal,
  type CallView,
  type LeanCall,
} from "@/server/services/call.service";

/**
 * Phase 12c — group calls, built on the 1:1 call model (call.service.ts).
 *
 * A group call is a Call with groupId set. It's "accepted" from the moment
 * it starts until the last participant leaves; activeParticipants is who's
 * in it right now (with the tab they're in it from), participantIds is
 * everyone who ever joined, calleeIds the members who were rung.
 *
 * - One active call per group: GroupCallLock (unique groupId).
 * - One active call per user: the same CallLine as 1:1 calls.
 * - At most MAX_GROUP_CALL_PARTICIPANTS: joining is ONE conditional $push
 *   (activeParticipants[MAX-1] must not exist), so two people racing for
 *   the last slot can't both get in.
 * - No background worker: pruneGroupCall drops participants silent for
 *   CALL_STALE_SECONDS (and anyone no longer a member) whenever the call is
 *   touched; the call ends when nobody is left.
 * - Signals go peer to peer through the server (relayGroupSignal): sender
 *   and recipient must both be current participants, and the sender a
 *   current member. The media topology itself (a mesh today) lives in the
 *   client behind GroupMediaTopology.
 */

export const MAX_GROUP_CALL_PARTICIPANTS = 4;
/** Groups this size or smaller ring every (free) member when a call starts; bigger groups only see the banner. */
export const GROUP_CALL_RING_MAX_MEMBERS = 8;

type LeanGroupCall = LeanCall & { groupId: Types.ObjectId; activeParticipants?: IGroupCallParticipant[] };

function toId(id: string | Types.ObjectId): Types.ObjectId {
  return typeof id === "string" ? new Types.ObjectId(id) : id;
}

function staleBefore(): Date {
  return new Date(Date.now() - CALL_STALE_SECONDS * 1000);
}

async function loadGroupCall(callId: string | Types.ObjectId): Promise<LeanGroupCall | null> {
  if (!Types.ObjectId.isValid(callId.toString())) return null;
  const call = await Call.findById(callId).lean<LeanGroupCall>();
  return call?.groupId ? call : null;
}

function isActiveParticipant(call: LeanGroupCall, userId: Types.ObjectId): boolean {
  return (call.activeParticipants ?? []).some((p) => p.userId.equals(userId));
}

// ---------------------------------------------------------------------------
// Views and live state
// ---------------------------------------------------------------------------

export interface GroupCallParticipantView extends CallPeer {
  muted: boolean;
  cameraOff: boolean;
  joinedAt: string;
}

export interface GroupCallSummary {
  callId: string;
  groupId: string;
  groupName: string;
  groupAvatarUrl: string | null;
  type: "voice" | "video";
  startedBy: CallPeer;
  startedAt: string;
  participants: GroupCallParticipantView[];
  maxParticipants: number;
}

async function summarize(call: LeanGroupCall): Promise<GroupCallSummary> {
  const active = call.activeParticipants ?? [];
  const [peers, group] = await Promise.all([
    peersById([call.callerId, ...active.map((p) => p.userId)]),
    Group.findById(call.groupId).select("name avatarUrl").lean(),
  ]);
  const peer = (id: Types.ObjectId): CallPeer =>
    peers.get(id.toString()) ?? { userId: id.toString(), name: "Unknown", username: "", avatarUrl: null };
  return {
    callId: call._id.toString(),
    groupId: call.groupId.toString(),
    groupName: group?.name ?? "Group",
    groupAvatarUrl: group?.avatarUrl ?? null,
    type: call.type,
    startedBy: peer(call.callerId),
    startedAt: call.startedAt.toISOString(),
    participants: active.map((p) => ({
      ...peer(p.userId),
      muted: p.muted,
      cameraOff: p.cameraOff,
      joinedAt: p.joinedAt.toISOString(),
    })),
    maxParticipants: MAX_GROUP_CALL_PARTICIPANTS,
  };
}

/**
 * group-call:state to every member (and `extra` — e.g. someone just
 * removed from the group): the banner, the list's call indicator, and the
 * in-call grid all follow it. call is null once the call is over.
 */
async function publishGroupState(groupId: Types.ObjectId, extra: Types.ObjectId[] = []): Promise<void> {
  const [members, call] = await Promise.all([
    GroupMember.find({ groupId }).select("userId").lean(),
    Call.findOne({ groupId, status: "accepted" }).lean<LeanGroupCall>(),
  ]);
  const summary = call ? await summarize(call) : null;
  const recipients = new Set([...members.map((m) => m.userId.toString()), ...extra.map((e) => e.toString())]);
  await realtimeProvider.publishMany(
    [...recipients].map((uid) => ({
      channel: userTopic(uid),
      event: "group-call:state",
      payload: { groupId: groupId.toString(), call: summary },
    }))
  );
}

// ---------------------------------------------------------------------------
// Ending, leaving and pruning
// ---------------------------------------------------------------------------

/** Ends the call once nobody is in it: lock and lines released, missed calls notified, everyone told. */
async function finishIfEmpty(callId: Types.ObjectId, extra: Types.ObjectId[] = []): Promise<boolean> {
  const now = new Date();
  const call = await Call.findById(callId).select("startedAt").lean();
  if (!call) return false;
  const ended = await Call.findOneAndUpdate(
    { _id: callId, status: "accepted", "activeParticipants.0": { $exists: false } },
    {
      $set: {
        status: "ended",
        endedAt: now,
        durationSeconds: Math.max(0, Math.round((now.getTime() - call.startedAt.getTime()) / 1000)),
      },
    },
    { new: true }
  ).lean<LeanGroupCall>();
  if (!ended) return false;

  await Promise.all([GroupCallLock.deleteOne({ callId }), CallLine.deleteMany({ callId })]);
  const joined = new Set(ended.participantIds.map((p) => p.toString()));
  const declined = new Set((ended.declinedIds ?? []).map((d) => d.toString()));
  const missed = ended.calleeIds.filter((c) => !joined.has(c.toString()) && !declined.has(c.toString()));
  if (missed.length > 0) {
    await createNotifications(missed, {
      actorId: ended.callerId,
      type: "missed_group_call",
      groupId: ended.groupId,
      callId: ended._id,
      callType: ended.type,
    });
  }
  await publishGroupState(ended.groupId, extra);
  return true;
}

/**
 * Takes a user out of the call (atomically). With `onlyIfStale`, only if
 * their last heartbeat is older than CALL_STALE_SECONDS — so a heartbeat
 * racing the prune wins. Returns false if they weren't in it.
 */
async function removeParticipant(
  callId: Types.ObjectId,
  userId: Types.ObjectId,
  options: { onlyIfStale?: boolean; endedBy?: Types.ObjectId } = {}
): Promise<boolean> {
  const match: Record<string, unknown> = { userId };
  if (options.onlyIfStale) match.seenAt = { $lte: staleBefore() };
  const updated = await Call.findOneAndUpdate(
    { _id: callId, status: "accepted", activeParticipants: { $elemMatch: match } },
    { $pull: { activeParticipants: { userId } }, ...(options.endedBy ? { $set: { endedBy: options.endedBy } } : {}) },
    { new: true }
  ).lean<LeanGroupCall>();
  if (!updated) return false;

  await CallLine.deleteOne({ userId, callId });
  if ((updated.activeParticipants ?? []).length === 0) {
    await finishIfEmpty(callId, [userId]);
  } else {
    await publishGroupState(updated.groupId, [userId]);
  }
  return true;
}

/** Drops participants who went silent or are no longer members. Ends the call if that empties it. */
export async function pruneGroupCall(callId: Types.ObjectId): Promise<void> {
  const call = await loadGroupCall(callId);
  if (!call || call.status !== "accepted") return;
  const active = call.activeParticipants ?? [];
  const cutoff = staleBefore();
  const memberIds = new Set(
    (await GroupMember.find({ groupId: call.groupId, userId: { $in: active.map((p) => p.userId) } }).select("userId").lean()).map((m) =>
      m.userId.toString()
    )
  );
  for (const p of active) {
    if (!memberIds.has(p.userId.toString())) await removeParticipant(call._id, p.userId);
    else if (p.seenAt <= cutoff) await removeParticipant(call._id, p.userId, { onlyIfStale: true });
  }
  // A call left with nobody in it (e.g. a crash between steps) is closed too.
  if (active.length === 0) await finishIfEmpty(call._id);
}

/** Lazy timeouts for the group calls of these groups and/or this user's group call. */
export async function pruneGroupCallsFor(scope: { groupIds?: Types.ObjectId[]; userId?: Types.ObjectId }): Promise<void> {
  const or: FilterQuery<ICall>[] = [];
  if (scope.groupIds?.length) or.push({ groupId: { $in: scope.groupIds } });
  if (scope.userId) or.push({ "activeParticipants.userId": scope.userId });
  if (or.length === 0) return;
  const calls = await Call.find({ status: "accepted", groupId: { $exists: true }, $or: or }).select("_id").lean();
  for (const c of calls) await pruneGroupCall(c._id);
}

/** Phase 12c rule A6: someone removed from (or leaving) the group is dropped from its call at once. */
export async function dropUserFromGroupCall(groupId: Types.ObjectId, userId: Types.ObjectId): Promise<void> {
  await connectToDatabase();
  const call = await Call.findOne({ groupId, status: "accepted", "activeParticipants.userId": userId }).select("_id").lean();
  if (call) await removeParticipant(call._id, userId);
}

/** A deleted group ends its call (everyone is dropped). `formerMembers` are told, since membership is gone. */
export async function endGroupCallForDeletedGroup(groupId: Types.ObjectId, formerMembers: Types.ObjectId[]): Promise<void> {
  await connectToDatabase();
  const call = await Call.findOneAndUpdate(
    { groupId, status: "accepted" },
    { $set: { activeParticipants: [] } },
    { new: false }
  ).lean<LeanGroupCall>();
  if (!call) {
    await GroupCallLock.deleteMany({ groupId });
    return;
  }
  await finishIfEmpty(call._id, formerMembers);
}

// ---------------------------------------------------------------------------
// Start / join / leave / decline
// ---------------------------------------------------------------------------

async function reserveGroupLock(groupId: Types.ObjectId, callId: Types.ObjectId): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await GroupCallLock.create({ groupId, callId });
      return true;
    } catch (err) {
      if ((err as { code?: number }).code !== 11000) throw err;
      const lock = await GroupCallLock.findOne({ groupId }).lean();
      if (!lock) continue;
      if (await Call.exists({ _id: lock.callId, status: "accepted" })) return false;
      await GroupCallLock.deleteOne({ _id: lock._id });
    }
  }
  return false;
}

export type GroupCallResult =
  | { ok: true; call: GroupCallSummary; viewerId: string }
  | { ok: false; reason: "call_in_progress"; callId: string }
  | { ok: false; reason: "rate_limited"; resetAt: Date }
  | { ok: false; reason: "not_found" | "already_in_call" | "call_full" | "not_active" | string };

/**
 * Starts a voice/video call in a group: a current member allowed to send
 * messages there (canSendGroupMessage). Small groups ring every free,
 * unblocked member; bigger ones only show the banner. If the group already
 * has a call, the caller is told to join it instead.
 */
export async function startGroupCall(
  groupId: string,
  userId: string | Types.ObjectId,
  type: "voice" | "video",
  deviceId: string
): Promise<GroupCallResult> {
  await connectToDatabase();
  if (!Types.ObjectId.isValid(groupId)) return { ok: false, reason: "not_found" };
  const gid = new Types.ObjectId(groupId);
  const uid = toId(userId);

  const limit = await rateLimiter.consume(`call-start:${uid}`, CALL_START_RATE_LIMIT.limit, CALL_START_RATE_LIMIT.windowSeconds);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", resetAt: limit.resetAt };

  const permission = await canSendGroupMessage(gid, uid);
  if (!permission.allowed) return { ok: false, reason: permission.reason === "not_member" ? "not_found" : permission.reason ?? "forbidden" };

  await Promise.all([pruneGroupCallsFor({ groupIds: [gid], userId: uid }), expireStaleCalls([uid])]);
  const existing = await Call.findOne({ groupId: gid, status: "accepted" }).select("_id").lean();
  if (existing) return { ok: false, reason: "call_in_progress", callId: existing._id.toString() };

  const now = new Date();
  const created = await Call.create({
    callerId: uid,
    calleeIds: [],
    participantIds: [uid],
    groupId: gid,
    type,
    status: "accepted",
    callerDeviceId: deviceId,
    startedAt: now,
    connectedAt: now,
    activeParticipants: [{ userId: uid, deviceId, joinedAt: now, seenAt: now, muted: false, cameraOff: false }],
  });

  if (!(await reserveGroupLock(gid, created._id))) {
    await Call.deleteOne({ _id: created._id });
    const other = await Call.findOne({ groupId: gid, status: "accepted" }).select("_id").lean();
    return other ? { ok: false, reason: "call_in_progress", callId: other._id.toString() } : { ok: false, reason: "not_active" };
  }
  if (!(await reserveLine(uid, created._id))) {
    await Promise.all([Call.deleteOne({ _id: created._id }), GroupCallLock.deleteOne({ callId: created._id })]);
    return { ok: false, reason: "already_in_call" };
  }

  await ringMembers(created.toObject() as unknown as LeanGroupCall);
  await publishGroupState(gid);
  const call = await loadGroupCall(created._id);
  return { ok: true, call: await summarize(call!), viewerId: uid.toString() };
}

/** Small groups: ring every other member who isn't on a call and has no block with the caller. */
async function ringMembers(call: LeanGroupCall): Promise<void> {
  const members = await GroupMember.find({ groupId: call.groupId }).select("userId").lean();
  if (members.length > GROUP_CALL_RING_MAX_MEMBERS) return;
  const others = members.map((m) => m.userId).filter((m) => !m.equals(call.callerId));
  if (others.length === 0) return;

  const [states, busyLines] = await Promise.all([
    getRelationshipStates(call.callerId, others),
    CallLine.find({ userId: { $in: others } }).select("userId").lean(),
  ]);
  const busy = new Set(busyLines.map((l) => l.userId.toString()));
  const rung = others.filter((m) => {
    const state = states.get(m.toString());
    return !busy.has(m.toString()) && !(state && (state.isBlockedByViewer || state.isBlockedByTarget));
  });
  if (rung.length === 0) return;

  await Call.updateOne({ _id: call._id }, { $set: { calleeIds: rung } });
  const withCallees = { ...call, calleeIds: rung };
  const ringingExpiresAt = new Date(Date.now() + RING_TIMEOUT_SECONDS * 1000).toISOString();
  const views = await Promise.all(rung.map((m) => viewFor(withCallees, m)));
  await realtimeProvider.publishMany(
    rung.map((m, i) => ({
      channel: userTopic(m),
      event: "call:incoming",
      payload: { call: { ...views[i]!, status: "ringing", ringingExpiresAt } satisfies CallView },
    }))
  );
}

/** Any current member can join while there's room; atomic, so the last slot goes to exactly one person. */
export async function joinGroupCall(callId: string, userId: string | Types.ObjectId, deviceId: string): Promise<GroupCallResult> {
  await connectToDatabase();
  const uid = toId(userId);
  const call = await loadGroupCall(callId);
  if (!call) return { ok: false, reason: "not_found" };
  if (!(await getGroupMembership(call.groupId, uid)).isMember) return { ok: false, reason: "not_found" };

  await pruneGroupCall(call._id);
  const fresh = await loadGroupCall(call._id);
  if (!fresh || fresh.status !== "accepted") return { ok: false, reason: "not_active" };
  if (isActiveParticipant(fresh, uid)) {
    const mine = fresh.activeParticipants!.find((p) => p.userId.equals(uid))!;
    if (mine.deviceId === deviceId) return { ok: true, call: await summarize(fresh), viewerId: uid.toString() };
    return { ok: false, reason: "already_in_call" }; // in it from another tab
  }

  await expireStaleCalls([uid]);
  if (!(await reserveLine(uid, call._id))) return { ok: false, reason: "already_in_call" };

  const now = new Date();
  const joined = await Call.findOneAndUpdate(
    {
      _id: call._id,
      status: "accepted",
      "activeParticipants.userId": { $ne: uid },
      [`activeParticipants.${MAX_GROUP_CALL_PARTICIPANTS - 1}`]: { $exists: false },
    },
    {
      $push: { activeParticipants: { userId: uid, deviceId, joinedAt: now, seenAt: now, muted: false, cameraOff: false } },
      $addToSet: { participantIds: uid },
    },
    { new: true }
  ).lean<LeanGroupCall>();
  if (!joined) {
    await CallLine.deleteOne({ userId: uid, callId: call._id });
    const after = await loadGroupCall(call._id);
    return { ok: false, reason: after?.status === "accepted" ? "call_full" : "not_active" };
  }

  await publishGroupState(joined.groupId);
  return { ok: true, call: await summarize(joined), viewerId: uid.toString() };
}

export async function leaveGroupCall(callId: string, userId: string | Types.ObjectId): Promise<{ ok: true } | { ok: false; reason: "not_found" | "not_active" }> {
  await connectToDatabase();
  const uid = toId(userId);
  const call = await loadGroupCall(callId);
  if (!call) return { ok: false, reason: "not_found" };
  return (await removeParticipant(call._id, uid, { endedBy: uid })) ? { ok: true } : { ok: false, reason: "not_active" };
}

/** A rung member says no: not counted as missed. The call goes on. */
export async function declineGroupCall(callId: string, userId: string | Types.ObjectId): Promise<{ ok: true } | { ok: false; reason: "not_found" }> {
  await connectToDatabase();
  const uid = toId(userId);
  const call = await loadGroupCall(callId);
  if (!call || !call.calleeIds.some((c) => c.equals(uid))) return { ok: false, reason: "not_found" };
  await Call.updateOne({ _id: call._id, participantIds: { $ne: uid } }, { $addToSet: { declinedIds: uid } });
  return { ok: true };
}

/** "Still here" every 15 s, plus your mute/camera state (shown on the others' tiles). Also prunes silent peers. */
export async function heartbeatGroupCall(
  callId: string,
  userId: string | Types.ObjectId,
  media?: { muted?: boolean; cameraOff?: boolean }
): Promise<{ ok: boolean }> {
  await connectToDatabase();
  const uid = toId(userId);
  const call = await loadGroupCall(callId);
  if (!call) return { ok: false };
  const set: Record<string, unknown> = { "activeParticipants.$.seenAt": new Date() };
  if (media?.muted !== undefined) set["activeParticipants.$.muted"] = media.muted;
  if (media?.cameraOff !== undefined) set["activeParticipants.$.cameraOff"] = media.cameraOff;
  const before = await Call.findOneAndUpdate(
    { _id: call._id, status: "accepted", "activeParticipants.userId": uid },
    { $set: set },
    { new: false }
  ).lean<LeanGroupCall>();
  if (!before) return { ok: false };

  const mine = before.activeParticipants?.find((p) => p.userId.equals(uid));
  const changed =
    (media?.muted !== undefined && media.muted !== mine?.muted) || (media?.cameraOff !== undefined && media.cameraOff !== mine?.cameraOff);
  if (changed) await publishGroupState(call.groupId);
  await pruneGroupCall(call._id);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Signaling and ICE
// ---------------------------------------------------------------------------

export type RelayGroupSignalResult =
  | { ok: true }
  | { ok: false; reason: "not_found" | "not_active" | "bad_recipient" }
  | { ok: false; reason: "rate_limited"; resetAt: Date };

/**
 * Forwards a signal from one participant to another, addressed to the
 * recipient's tab. Both must be in the call right now and the sender must
 * still be a member — so someone removed from the group is refused at once.
 */
export async function relayGroupSignal(
  callId: string,
  userId: string | Types.ObjectId,
  to: string | undefined,
  signal: CallSignal
): Promise<RelayGroupSignalResult> {
  await connectToDatabase();
  const uid = toId(userId);
  const call = await loadGroupCall(callId);
  if (!call || !isActiveParticipant(call, uid)) return { ok: false, reason: "not_found" };
  if (!(await getGroupMembership(call.groupId, uid)).isMember) return { ok: false, reason: "not_found" };

  const limit = await rateLimiter.consume(`call-signal:${uid}:${callId}`, CALL_SIGNAL_RATE_LIMIT.limit, CALL_SIGNAL_RATE_LIMIT.windowSeconds);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", resetAt: limit.resetAt };

  const target = to && Types.ObjectId.isValid(to) ? call.activeParticipants?.find((p) => p.userId.equals(to)) : undefined;
  if (!target || target.userId.equals(uid)) return { ok: false, reason: "bad_recipient" };

  await realtimeProvider.publish(userTopic(target.userId), "call:signal", {
    callId,
    from: uid.toString(),
    toDevice: target.deviceId,
    signal,
  });
  return { ok: true };
}

/** ICE servers only for someone in the call right now. */
export async function getGroupIceServers(callId: string, userId: string | Types.ObjectId) {
  await connectToDatabase();
  const uid = toId(userId);
  const call = await loadGroupCall(callId);
  if (!call) return { ok: false as const, reason: "not_found" as const };
  if (!isActiveParticipant(call, uid)) return { ok: false as const, reason: "not_active" as const };
  return { ok: true as const, ...iceServersFor(uid) };
}

// ---------------------------------------------------------------------------
// Reads: the banner, the chats list indicator
// ---------------------------------------------------------------------------

/** The group's ongoing call for the "Ongoing call" banner — members only. */
export async function getActiveGroupCall(
  groupId: string,
  userId: string | Types.ObjectId
): Promise<{ ok: true; call: GroupCallSummary | null } | { ok: false; reason: "not_found" }> {
  await connectToDatabase();
  if (!Types.ObjectId.isValid(groupId)) return { ok: false, reason: "not_found" };
  const gid = new Types.ObjectId(groupId);
  if (!(await getGroupMembership(gid, toId(userId))).isMember) return { ok: false, reason: "not_found" };
  await pruneGroupCallsFor({ groupIds: [gid] });
  const call = await Call.findOne({ groupId: gid, status: "accepted" }).lean<LeanGroupCall>();
  return { ok: true, call: call ? await summarize(call) : null };
}

/** groupId → its ongoing call (for the chats list), after the lazy timeouts. */
export async function activeGroupCallsFor(
  groupIds: Types.ObjectId[]
): Promise<Map<string, { callId: string; type: "voice" | "video"; participantCount: number }>> {
  if (groupIds.length === 0) return new Map();
  await pruneGroupCallsFor({ groupIds });
  const calls = await Call.find({ groupId: { $in: groupIds }, status: "accepted" })
    .select("groupId type activeParticipants.userId")
    .lean<LeanGroupCall[]>();
  return new Map(
    calls.map((c) => [
      c.groupId.toString(),
      { callId: c._id.toString(), type: c.type, participantCount: (c.activeParticipants ?? []).length },
    ])
  );
}

// ---------------------------------------------------------------------------
// One entry point per call action for the /api/calls/{id}/… routes:
// group calls here, 1:1 calls in call.service.ts (unchanged).
// ---------------------------------------------------------------------------

async function isGroupCall(callId: string): Promise<boolean> {
  if (!Types.ObjectId.isValid(callId)) return false;
  await connectToDatabase();
  return Boolean(await Call.exists({ _id: new Types.ObjectId(callId), groupId: { $exists: true } }));
}

/** Hang up: leave a group call; cancel / decline / end a 1:1 call. */
export async function hangUpCall(callId: string, userId: string | Types.ObjectId) {
  if (await isGroupCall(callId)) {
    const left = await leaveGroupCall(callId, userId);
    return left.ok ? { ok: true as const, call: null } : left;
  }
  return endCall(callId, userId);
}

export async function declineAnyCall(callId: string, userId: string | Types.ObjectId) {
  if (await isGroupCall(callId)) {
    const declined = await declineGroupCall(callId, userId);
    return declined.ok ? { ok: true as const, call: null } : declined;
  }
  return declineCall(callId, userId);
}

export async function heartbeatAnyCall(callId: string, userId: string | Types.ObjectId, media?: { muted?: boolean; cameraOff?: boolean }) {
  return (await isGroupCall(callId)) ? heartbeatGroupCall(callId, userId, media) : heartbeatCall(callId, userId);
}

export async function relayAnySignal(callId: string, userId: string | Types.ObjectId, signal: CallSignal, to?: string) {
  return (await isGroupCall(callId)) ? relayGroupSignal(callId, userId, to, signal) : relaySignal(callId, userId, signal);
}

export async function getIceServersForCall(callId: string, userId: string | Types.ObjectId) {
  return (await isGroupCall(callId)) ? getGroupIceServers(callId, userId) : getIceServers(callId, userId);
}

/** A call you're part of. Group calls: members only, after pruning. */
export async function getAnyCall(callId: string, userId: string | Types.ObjectId): Promise<CallView | null> {
  if (!(await isGroupCall(callId))) return getCall(callId, userId);
  const uid = toId(userId);
  const call = await loadGroupCall(callId);
  if (!call || !(await getGroupMembership(call.groupId, uid)).isMember) return null;
  await pruneGroupCall(call._id);
  const fresh = await loadGroupCall(call._id);
  return fresh ? viewFor(fresh, uid) : null;
}
