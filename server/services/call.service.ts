import { createHmac } from "crypto";
import { Types, type FilterQuery } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Call, CallLine, ACTIVE_CALL_STATUSES, type ICall, type CallStatus } from "@/models/Misc";
import { User } from "@/models/User";
import { Group } from "@/models/Group";
import { canCall } from "@/server/services/relationship.service";
import { rateLimiter } from "@/server/lib/rate-limit";
import { realtimeProvider, type RealtimeMessage } from "@/server/services/realtime/realtime-provider";
import { userTopic } from "@/server/services/realtime/user-topic.service";
import { createNotification } from "@/server/services/notification.service";
import { encodeCursor, decodeCursor, cursorFilter } from "@/server/lib/cursor-pagination";

/**
 * Phase 12b — 1:1 voice/video calls.
 *
 * State: ringing → accepted → ended, or declined / cancelled / missed /
 * busy. Every transition is ONE conditional update on the current status
 * (findOneAndUpdate({ status: "ringing", … })), so two tabs or two requests
 * can't both accept or end a call — the loser gets "not_ringing" /
 * "not_active".
 *
 * One active call per user: a CallLine row (unique userId) per participant
 * while the call is ringing or accepted. Calling someone who has a line
 * records a "busy" call.
 *
 * No background worker: stale calls are finished lazily by
 * expireStaleCalls(), which runs before every call operation and history
 * read for the users involved — ringing past RING_TIMEOUT_SECONDS becomes
 * missed (even if the caller's tab closed), and an accepted call whose
 * caller or callee stopped heart-beating for CALL_STALE_SECONDS ends.
 *
 * Signaling is relayed by the server to the other participant's private
 * user:{id} topic (browsers can't broadcast — Phase 9). SDP and ICE
 * candidates are never stored or logged.
 */

export const RING_TIMEOUT_SECONDS = 40;
export const CALL_STALE_SECONDS = 45;
export const CALL_START_RATE_LIMIT = { limit: 10, windowSeconds: 60 };
export const CALL_SIGNAL_RATE_LIMIT = { limit: 300, windowSeconds: 60 };

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

function toId(id: string | Types.ObjectId): Types.ObjectId {
  return typeof id === "string" ? new Types.ObjectId(id) : id;
}

export type LeanCall = Pick<
  ICall,
  | "_id"
  | "groupId"
  | "declinedIds"
  | "callerId"
  | "calleeIds"
  | "participantIds"
  | "type"
  | "status"
  | "callerDeviceId"
  | "calleeDeviceId"
  | "startedAt"
  | "ringingExpiresAt"
  | "connectedAt"
  | "endedAt"
  | "durationSeconds"
>;

function isParticipant(call: Pick<ICall, "participantIds">, userId: Types.ObjectId): boolean {
  return call.participantIds.some((p) => p.equals(userId));
}

function otherParticipant(call: Pick<ICall, "callerId" | "calleeIds">, userId: Types.ObjectId): Types.ObjectId {
  return call.callerId.equals(userId) ? call.calleeIds[0]! : call.callerId;
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

export interface CallPeer {
  userId: string;
  name: string;
  username: string;
  avatarUrl: string | null;
}

export interface CallView {
  callId: string;
  type: "voice" | "video";
  status: CallStatus;
  /** From the viewer's side. */
  direction: "outgoing" | "incoming";
  peer: CallPeer;
  startedAt: string;
  ringingExpiresAt: string | null;
  connectedAt: string | null;
  endedAt: string | null;
  durationSeconds: number | null;
  /** Phase 12c — set for group calls (peer is then who started it). */
  group: { groupId: string; name: string; avatarUrl: string | null } | null;
  /** Phase 12c — group calls: how many people joined. */
  participantCount: number | null;
}

type GroupInfo = NonNullable<CallView["group"]>;

async function groupsById(ids: Types.ObjectId[]): Promise<Map<string, GroupInfo>> {
  if (ids.length === 0) return new Map();
  const groups = await Group.find({ _id: { $in: ids } }).select("name avatarUrl").lean();
  return new Map(groups.map((g) => [g._id.toString(), { groupId: g._id.toString(), name: g.name, avatarUrl: g.avatarUrl ?? null }]));
}

/** A group call from one member's side: rung and never joined → missed; rung and declined → declined. */
function groupStatusFor(call: LeanCall, viewer: Types.ObjectId): CallStatus {
  if (call.status !== "ended") return call.status;
  const joined = call.participantIds.some((p) => p.equals(viewer));
  if (joined || call.callerId.equals(viewer)) return "ended";
  if ((call.declinedIds ?? []).some((d) => d.equals(viewer))) return "declined";
  return call.calleeIds.some((c) => c.equals(viewer)) ? "missed" : "ended";
}

export async function peersById(ids: Types.ObjectId[]): Promise<Map<string, CallPeer>> {
  const users = await User.find({ _id: { $in: ids } }).select("name username avatarUrl").lean();
  return new Map(
    users.map((u) => [u._id.toString(), { userId: u._id.toString(), name: u.name, username: u.username, avatarUrl: u.avatarUrl ?? null }])
  );
}

function toView(
  call: LeanCall,
  viewer: Types.ObjectId,
  peers: Map<string, CallPeer>,
  groups: Map<string, GroupInfo> = new Map()
): CallView {
  // Group calls show who started them; 1:1 calls show the other person.
  const other = call.groupId ? call.callerId : otherParticipant(call, viewer);
  const group = call.groupId
    ? groups.get(call.groupId.toString()) ?? { groupId: call.groupId.toString(), name: "Group", avatarUrl: null }
    : null;
  return {
    callId: call._id.toString(),
    type: call.type,
    status: call.groupId ? groupStatusFor(call, viewer) : call.status,
    direction: call.callerId.equals(viewer) ? "outgoing" : "incoming",
    group,
    participantCount: call.groupId ? call.participantIds.length : null,
    peer: peers.get(other.toString()) ?? { userId: other.toString(), name: "Unknown", username: "", avatarUrl: null },
    startedAt: call.startedAt.toISOString(),
    ringingExpiresAt: call.ringingExpiresAt?.toISOString() ?? null,
    connectedAt: call.connectedAt?.toISOString() ?? null,
    endedAt: call.endedAt?.toISOString() ?? null,
    durationSeconds: call.durationSeconds ?? null,
  };
}

export async function viewFor(call: LeanCall, viewer: Types.ObjectId): Promise<CallView> {
  const [peers, groups] = await Promise.all([
    peersById([...call.participantIds, call.callerId]),
    groupsById(call.groupId ? [call.groupId] : []),
  ]);
  return toView(call, viewer, peers, groups);
}

// ---------------------------------------------------------------------------
// Finishing calls
// ---------------------------------------------------------------------------

/** What the callee missed: no answer, the caller gave up while ringing, or they were busy. */
const MISSED_FOR_CALLEE: CallStatus[] = ["missed", "cancelled", "busy"];

async function afterTerminal(call: LeanCall): Promise<void> {
  await CallLine.deleteMany({ callId: call._id });
  await realtimeProvider.publishMany(
    call.participantIds.map((p) => ({
      channel: userTopic(p),
      event: "call:ended",
      payload: { callId: call._id.toString(), status: call.status, durationSeconds: call.durationSeconds ?? null },
    }))
  );
  if (MISSED_FOR_CALLEE.includes(call.status)) {
    for (const callee of call.calleeIds) {
      await createNotification({
        recipientId: callee,
        actorId: call.callerId,
        type: "missed_call",
        callId: call._id,
        callType: call.type,
      });
    }
  }
}

/** Atomically moves a call from one of `from` to a terminal status. Returns null if it wasn't in `from` any more. */
async function finish(
  filter: FilterQuery<ICall>,
  from: CallStatus[],
  status: CallStatus,
  extra: Partial<ICall> = {}
): Promise<LeanCall | null> {
  const updated = await Call.findOneAndUpdate(
    { ...filter, status: { $in: from } },
    { $set: { status, ...extra } },
    { new: true }
  ).lean<LeanCall>();
  if (updated) await afterTerminal(updated);
  return updated;
}

function durationBetween(start: Date | undefined, end: Date): number {
  return start ? Math.max(0, Math.round((end.getTime() - start.getTime()) / 1000)) : 0;
}

/**
 * Lazy timeouts: ringing past ringingExpiresAt → missed; accepted with a
 * silent side (no heartbeat for CALL_STALE_SECONDS) → ended at the last
 * time both were seen. Safe to run concurrently (each finish is atomic).
 */
export async function expireStaleCalls(userIds: (string | Types.ObjectId)[]): Promise<void> {
  await connectToDatabase();
  const now = new Date();
  const staleBefore = new Date(now.getTime() - CALL_STALE_SECONDS * 1000);
  const candidates = await Call.find({
    participantIds: { $in: userIds.map((id) => toId(id)) },
    $or: [
      { status: "ringing", ringingExpiresAt: { $lte: now } },
      { status: "accepted", $or: [{ callerSeenAt: { $lte: staleBefore } }, { calleeSeenAt: { $lte: staleBefore } }] },
    ],
  })
    .select("_id status ringingExpiresAt connectedAt callerSeenAt calleeSeenAt")
    .lean();

  for (const call of candidates) {
    if (call.status === "ringing") {
      await finish({ _id: call._id }, ["ringing"], "missed", { endedAt: call.ringingExpiresAt ?? now });
    } else {
      const seen = [call.callerSeenAt, call.calleeSeenAt].filter((d): d is Date => Boolean(d));
      const lastBoth = seen.length > 0 ? new Date(Math.min(...seen.map((d) => d.getTime()))) : now;
      await finish(
        { _id: call._id, $or: [{ callerSeenAt: { $lte: staleBefore } }, { calleeSeenAt: { $lte: staleBefore } }] },
        ["accepted"],
        "ended",
        { endedAt: lastBoth, durationSeconds: durationBetween(call.connectedAt, lastBoth) }
      );
    }
  }
}

/** Takes the user's line for this call. A line left on a finished call is reclaimed once. */
export async function reserveLine(userId: Types.ObjectId, callId: Types.ObjectId): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await CallLine.create({ userId, callId });
      return true;
    } catch (err) {
      if ((err as { code?: number }).code !== 11000) throw err;
      const line = await CallLine.findOne({ userId }).lean();
      if (!line) continue;
      const active = await Call.exists({ _id: line.callId, status: { $in: ACTIVE_CALL_STATUSES } });
      if (active) return false;
      await CallLine.deleteOne({ _id: line._id });
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Transitions
// ---------------------------------------------------------------------------

export type StartCallResult =
  | { ok: true; call: CallView }
  | { ok: false; reason: "busy"; callId: string }
  | { ok: false; reason: "self" | "already_in_call" | "not_found" | string }
  | { ok: false; reason: "rate_limited"; resetAt: Date };

export async function startCall(
  callerId: string | Types.ObjectId,
  calleeId: string | Types.ObjectId,
  type: "voice" | "video",
  deviceId: string
): Promise<StartCallResult> {
  await connectToDatabase();
  const caller = toId(callerId);
  const callee = toId(calleeId);
  if (caller.equals(callee)) return { ok: false, reason: "self" };

  const limit = await rateLimiter.consume(`call-start:${caller}`, CALL_START_RATE_LIMIT.limit, CALL_START_RATE_LIMIT.windowSeconds);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", resetAt: limit.resetAt };

  if (!(await User.exists({ _id: callee }))) return { ok: false, reason: "not_found" };
  const permission = await canCall(caller, callee);
  if (!permission.allowed) return { ok: false, reason: permission.reason ?? "forbidden" };

  await expireStaleCalls([caller, callee]);

  const now = new Date();
  const created = await Call.create({
    callerId: caller,
    calleeIds: [callee],
    participantIds: [caller, callee],
    type,
    status: "ringing",
    callerDeviceId: deviceId,
    startedAt: now,
    ringingExpiresAt: new Date(now.getTime() + RING_TIMEOUT_SECONDS * 1000),
  });

  if (!(await reserveLine(caller, created._id))) {
    await Call.deleteOne({ _id: created._id }); // it never rang
    return { ok: false, reason: "already_in_call" };
  }
  if (!(await reserveLine(callee, created._id))) {
    await finish({ _id: created._id }, ["ringing"], "busy", { endedAt: now });
    return { ok: false, reason: "busy", callId: created._id.toString() };
  }

  const call = created.toObject() as unknown as LeanCall;
  const peers = await peersById(call.participantIds);
  await realtimeProvider.publish(userTopic(callee), "call:incoming", { call: toView(call, callee, peers) });
  return { ok: true, call: toView(call, caller, peers) };
}

export type CallActionResult =
  | { ok: true; call: CallView }
  | { ok: false; reason: "not_found" | "not_ringing" | "not_active" };

async function loadParticipantCall(callId: string, userId: Types.ObjectId): Promise<LeanCall | null> {
  if (!Types.ObjectId.isValid(callId)) return null;
  const call = await Call.findById(callId).lean<LeanCall>();
  return call && isParticipant(call, userId) ? call : null;
}

/** The callee answers in one tab (deviceId); every other tab stops ringing on call:accepted. */
export async function acceptCall(callId: string, userId: string | Types.ObjectId, deviceId: string): Promise<CallActionResult> {
  await connectToDatabase();
  const uid = toId(userId);
  await expireStaleCalls([uid]);
  if (!Types.ObjectId.isValid(callId)) return { ok: false, reason: "not_found" };

  const now = new Date();
  const accepted = await Call.findOneAndUpdate(
    { _id: new Types.ObjectId(callId), calleeIds: uid, status: "ringing", ringingExpiresAt: { $gt: now } },
    { $set: { status: "accepted", connectedAt: now, callerSeenAt: now, calleeSeenAt: now, calleeDeviceId: deviceId } },
    { new: true }
  ).lean<LeanCall>();
  if (!accepted) {
    const call = await loadParticipantCall(callId, uid);
    return { ok: false, reason: call && call.calleeIds.some((c) => c.equals(uid)) ? "not_ringing" : "not_found" };
  }

  await realtimeProvider.publishMany(
    accepted.participantIds.map((p) => ({
      channel: userTopic(p),
      event: "call:accepted",
      payload: { callId, calleeDeviceId: deviceId },
    }))
  );
  return { ok: true, call: await viewFor(accepted, uid) };
}

export async function declineCall(callId: string, userId: string | Types.ObjectId): Promise<CallActionResult> {
  await connectToDatabase();
  const uid = toId(userId);
  await expireStaleCalls([uid]);
  if (!Types.ObjectId.isValid(callId)) return { ok: false, reason: "not_found" };

  const declined = await finish({ _id: new Types.ObjectId(callId), calleeIds: uid }, ["ringing"], "declined", {
    endedAt: new Date(),
    endedBy: uid,
  });
  if (!declined) {
    const call = await loadParticipantCall(callId, uid);
    return { ok: false, reason: call && call.calleeIds.some((c) => c.equals(uid)) ? "not_ringing" : "not_found" };
  }
  return { ok: true, call: await viewFor(declined, uid) };
}

/**
 * Hang up: the caller while ringing → cancelled; the callee while ringing
 * → declined; either side once accepted → ended (with the duration).
 */
export async function endCall(callId: string, userId: string | Types.ObjectId): Promise<CallActionResult> {
  await connectToDatabase();
  const uid = toId(userId);
  await expireStaleCalls([uid]);
  const call = await loadParticipantCall(callId, uid);
  if (!call) return { ok: false, reason: "not_found" };

  const now = new Date();
  let finished: LeanCall | null = null;
  if (call.status === "ringing") {
    const isCaller = call.callerId.equals(uid);
    finished = await finish({ _id: call._id }, ["ringing"], isCaller ? "cancelled" : "declined", { endedAt: now, endedBy: uid });
  } else if (call.status === "accepted") {
    finished = await finish({ _id: call._id }, ["accepted"], "ended", {
      endedAt: now,
      endedBy: uid,
      durationSeconds: durationBetween(call.connectedAt, now),
    });
  }
  if (!finished) return { ok: false, reason: "not_active" };
  return { ok: true, call: await viewFor(finished, uid) };
}

/** While accepted, each side heart-beats; a side silent for CALL_STALE_SECONDS ends the call (lazily). */
export async function heartbeatCall(callId: string, userId: string | Types.ObjectId): Promise<{ ok: boolean }> {
  await connectToDatabase();
  const uid = toId(userId);
  if (!Types.ObjectId.isValid(callId)) return { ok: false };
  const id = new Types.ObjectId(callId);
  const now = new Date();
  const [asCaller, asCallee] = await Promise.all([
    Call.updateOne({ _id: id, callerId: uid, status: "accepted" }, { $set: { callerSeenAt: now } }),
    Call.updateOne({ _id: id, calleeIds: uid, status: "accepted" }, { $set: { calleeSeenAt: now } }),
  ]);
  return { ok: asCaller.matchedCount + asCallee.matchedCount > 0 };
}

/** Reading a call also settles its timeout (e.g. the ringing tab asks after 40 s). */
export async function getCall(callId: string, userId: string | Types.ObjectId): Promise<CallView | null> {
  await connectToDatabase();
  const uid = toId(userId);
  await expireStaleCalls([uid]);
  const call = await loadParticipantCall(callId, uid);
  return call ? viewFor(call, uid) : null;
}

/** The user's ringing/accepted call, if any — lets a freshly opened tab ring for an incoming call. */
export async function getActiveCall(userId: string | Types.ObjectId): Promise<CallView | null> {
  await connectToDatabase();
  const uid = toId(userId);
  await expireStaleCalls([uid]);
  // 1:1 only — a group call isn't resumed in a new tab (its banner offers Join instead).
  const call = await Call.findOne({ participantIds: uid, status: { $in: ACTIVE_CALL_STATUSES }, groupId: { $exists: false } }).lean<LeanCall>();
  return call ? viewFor(call, uid) : null;
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

export type CallHistoryFilter = "all" | "missed" | "incoming" | "outgoing";

export interface CallHistoryPage {
  items: CallView[];
  nextCursor: string | null;
}

export async function listCalls(
  userId: string | Types.ObjectId,
  options: { filter?: CallHistoryFilter; cursor?: string | null; limit?: number } = {}
): Promise<CallHistoryPage> {
  await connectToDatabase();
  const uid = toId(userId);
  await expireStaleCalls([uid]);
  const take = Math.min(Math.max(options.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);

  // Calls you were in, plus group calls you were rung for (Phase 12c).
  const conditions: FilterQuery<ICall>[] = [
    { $or: [{ participantIds: uid }, { calleeIds: uid }] },
    { status: { $nin: ACTIVE_CALL_STATUSES } },
  ];
  switch (options.filter ?? "all") {
    case "incoming":
      conditions.push({ callerId: { $ne: uid } });
      break;
    case "outgoing":
      conditions.push({ callerId: uid });
      break;
    case "missed":
      conditions.push({
        $or: [
          { groupId: { $exists: false }, calleeIds: uid, status: { $in: MISSED_FOR_CALLEE } },
          { groupId: { $exists: true }, calleeIds: uid, participantIds: { $ne: uid }, declinedIds: { $ne: uid }, status: "ended" },
        ],
      });
      break;
  }
  if (options.cursor) {
    const decoded = decodeCursor(options.cursor);
    if (decoded) conditions.push(cursorFilter(decoded, "startedAt"));
  }

  const rows = await Call.find({ $and: conditions }).sort({ startedAt: -1, _id: -1 }).limit(take + 1).lean<LeanCall[]>();
  const hasMore = rows.length > take;
  const page = hasMore ? rows.slice(0, take) : rows;
  const [peers, groups] = await Promise.all([
    peersById(page.flatMap((c) => [...c.participantIds, c.callerId])),
    groupsById(page.flatMap((c) => (c.groupId ? [c.groupId] : []))),
  ]);
  const last = page[page.length - 1];
  return {
    items: page.map((c) => toView(c, uid, peers, groups)),
    nextCursor: hasMore && last ? encodeCursor(last.startedAt, last._id) : null,
  };
}

// ---------------------------------------------------------------------------
// Signaling relay
// ---------------------------------------------------------------------------

export interface IceCandidateInit {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
}

export type CallSignal =
  | { type: "offer"; sdp: string }
  | { type: "answer"; sdp: string }
  | { type: "candidates"; candidates: IceCandidateInit[] };

export type RelaySignalResult =
  | { ok: true }
  | { ok: false; reason: "not_found" | "not_active" }
  | { ok: false; reason: "rate_limited"; resetAt: Date };

/**
 * Forwards an offer/answer/candidate batch to the other participant's
 * user:{id} topic, addressed to the tab that placed/answered the call.
 * Only while the call is accepted. The payload is never stored or logged.
 */
export async function relaySignal(callId: string, userId: string | Types.ObjectId, signal: CallSignal): Promise<RelaySignalResult> {
  await connectToDatabase();
  const uid = toId(userId);
  const call = await loadParticipantCall(callId, uid);
  if (!call) return { ok: false, reason: "not_found" };

  const limit = await rateLimiter.consume(
    `call-signal:${uid}:${callId}`,
    CALL_SIGNAL_RATE_LIMIT.limit,
    CALL_SIGNAL_RATE_LIMIT.windowSeconds
  );
  if (!limit.allowed) return { ok: false, reason: "rate_limited", resetAt: limit.resetAt };
  if (call.status !== "accepted") return { ok: false, reason: "not_active" };

  const fromCaller = call.callerId.equals(uid);
  const to = otherParticipant(call, uid);
  const message: RealtimeMessage = {
    channel: userTopic(to),
    event: "call:signal",
    payload: {
      callId,
      toDevice: fromCaller ? call.calleeDeviceId ?? null : call.callerDeviceId ?? null,
      signal,
    },
  };
  await realtimeProvider.publish(message.channel, message.event, message.payload);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// ICE servers
// ---------------------------------------------------------------------------

const DEFAULT_STUN_URLS = ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"];
const DEFAULT_TURN_TTL_SECONDS = 60 * 60;

export interface IceServer {
  urls: string[];
  username?: string;
  credential?: string;
}

function listEnv(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Time-limited TURN credentials from a shared secret (the "TURN REST API"
 * scheme coturn's use-auth-secret implements): username = "<expiry unix
 * seconds>:<userId>", credential = base64(HMAC-SHA1(secret, username)).
 * The TURN server rejects them after the expiry.
 */
export function turnCredentials(
  userId: string,
  secret: string,
  ttlSeconds: number,
  now: number = Date.now()
): { username: string; credential: string; expiresAt: number } {
  const expiresAt = Math.floor(now / 1000) + ttlSeconds;
  const username = `${expiresAt}:${userId}`;
  const credential = createHmac("sha1", secret).update(username).digest("base64");
  return { username, credential, expiresAt: expiresAt * 1000 };
}

/** STUN always; TURN (time-limited credentials for this user) when TURN_URLS + TURN_SHARED_SECRET are set. */
export function iceServersFor(userId: Types.ObjectId): { iceServers: IceServer[]; expiresAt: number | null } {
  const stun = listEnv(process.env.STUN_URLS);
  const iceServers: IceServer[] = [{ urls: stun.length > 0 ? stun : DEFAULT_STUN_URLS }];
  const turnUrls = listEnv(process.env.TURN_URLS);
  const secret = process.env.TURN_SHARED_SECRET;
  if (turnUrls.length === 0 || !secret) return { iceServers, expiresAt: null };

  const ttl = Number(process.env.TURN_CREDENTIAL_TTL_SECONDS) || DEFAULT_TURN_TTL_SECONDS;
  const creds = turnCredentials(userId.toString(), secret, ttl);
  iceServers.push({ urls: turnUrls, username: creds.username, credential: creds.credential });
  return { iceServers, expiresAt: creds.expiresAt };
}

export type IceServersResult =
  | { ok: true; iceServers: IceServer[]; expiresAt: number | null }
  | { ok: false; reason: "not_found" | "not_active" };

/** Only for a participant of a ringing/accepted call. STUN always; TURN when TURN_URLS + TURN_SHARED_SECRET are set. */
export async function getIceServers(callId: string, userId: string | Types.ObjectId): Promise<IceServersResult> {
  await connectToDatabase();
  const uid = toId(userId);
  const call = await loadParticipantCall(callId, uid);
  if (!call) return { ok: false, reason: "not_found" };
  if (!ACTIVE_CALL_STATUSES.includes(call.status)) return { ok: false, reason: "not_active" };
  return { ok: true, ...iceServersFor(uid) };
}
