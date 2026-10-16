import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Session, type ISession } from "@/models/Misc";
import { rateLimiter } from "@/server/lib/rate-limit";
import { parseUserAgent, type DeviceType } from "@/lib/user-agent";
import { lockSession, revokeBeryvaDevicesForSessions } from "@/server/beryva/lock/lock.service";

/**
 * Phase 14 — Settings → Devices. Every sign-in already creates a Session
 * row (auth.service.ts issueSession) and every request already checks it
 * (server/lib/session.ts getCurrentSession), so revoking a row signs that
 * device out on its next request — API routes, pages and realtime token
 * refreshes alike. Only the owner can list or revoke their sessions: every
 * query here is filtered by userId.
 *
 * Sessions from before Phase 14 have no browser/os fields; they're read
 * from the stored user agent instead, so they show up and can be revoked
 * like any other. Nobody is signed out by the upgrade.
 */

/** Same lifetime as the session JWT (server/lib/session.ts) — older rows can't be used any more. */
export const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
export const SESSION_REVOKE_RATE_LIMIT = { limit: 20, windowSeconds: 10 * 60 };

export interface SessionView {
  sessionId: string;
  label: string;
  browser: string;
  os: string;
  deviceType: DeviceType;
  createdAt: string;
  lastActiveAt: string;
  current: boolean;
}

export type RevokeSessionResult =
  | { ok: true; revoked: number }
  | { ok: false; reason: "not_found" | "current_session" }
  | { ok: false; reason: "rate_limited"; resetAt: Date };

function toId(id: string | Types.ObjectId): Types.ObjectId {
  return typeof id === "string" ? new Types.ObjectId(id) : id;
}

function liveFilter(userId: Types.ObjectId) {
  return { userId, revokedAt: { $exists: false }, createdAt: { $gt: new Date(Date.now() - SESSION_LIFETIME_MS) } };
}

function toView(row: Pick<ISession, "_id" | "browser" | "os" | "deviceType" | "userAgent" | "deviceName" | "createdAt" | "lastActiveAt">, currentId: string): SessionView {
  // Before Phase 14, deviceName held the first 80 characters of the user agent.
  const parsed = parseUserAgent(row.userAgent ?? row.deviceName);
  const browser = row.browser ?? parsed.browser;
  const os = row.os ?? parsed.os;
  return {
    sessionId: row._id.toString(),
    label: row.browser ? `${browser} on ${os}` : parsed.label,
    browser,
    os,
    deviceType: row.deviceType ?? parsed.deviceType,
    createdAt: row.createdAt.toISOString(),
    lastActiveAt: (row.lastActiveAt ?? row.createdAt).toISOString(),
    current: row._id.toString() === currentId,
  };
}

/** Your signed-in devices, the current one first, then most recently active. */
export async function listSessions(userId: string | Types.ObjectId, currentSessionId: string): Promise<SessionView[]> {
  await connectToDatabase();
  const rows = await Session.find(liveFilter(toId(userId)))
    .select("browser os deviceType userAgent deviceName createdAt lastActiveAt")
    .sort({ lastActiveAt: -1 })
    .limit(100)
    .lean<ISession[]>();
  const views = rows.map((row) => toView(row, currentSessionId));
  return [...views.filter((v) => v.current), ...views.filter((v) => !v.current)];
}

async function consumeRevokeLimit(userId: Types.ObjectId) {
  return rateLimiter.consume(`session-revoke:${userId}`, SESSION_REVOKE_RATE_LIMIT.limit, SESSION_REVOKE_RATE_LIMIT.windowSeconds);
}

/** Signs one of your OTHER devices out. Someone else's session id is simply not_found. */
export async function revokeSession(
  userId: string | Types.ObjectId,
  currentSessionId: string,
  sessionId: string
): Promise<RevokeSessionResult> {
  await connectToDatabase();
  const uid = toId(userId);
  if (!Types.ObjectId.isValid(sessionId)) return { ok: false, reason: "not_found" };
  if (sessionId === currentSessionId) return { ok: false, reason: "current_session" };
  const limit = await consumeRevokeLimit(uid);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", resetAt: limit.resetAt };

  const result = await Session.updateOne({ _id: new Types.ObjectId(sessionId), userId: uid, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } });
  if (result.modifiedCount === 0) return { ok: false, reason: "not_found" };
  // Phase I-4: the Beryva devices last used with that session lose their PIN (a lost phone).
  await revokeBeryvaDevicesForSessions(uid, [new Types.ObjectId(sessionId)], { sessionId: currentSessionId });
  return { ok: true, revoked: 1 };
}

/** "Log out all other devices": every session of yours except this one. */
export async function revokeOtherSessions(userId: string | Types.ObjectId, currentSessionId: string): Promise<RevokeSessionResult> {
  await connectToDatabase();
  const uid = toId(userId);
  const limit = await consumeRevokeLimit(uid);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", resetAt: limit.resetAt };

  const keep = Types.ObjectId.isValid(currentSessionId) ? new Types.ObjectId(currentSessionId) : null;
  const filter = { userId: uid, revokedAt: { $exists: false }, ...(keep ? { _id: { $ne: keep } } : {}) };
  const revoking = await Session.find(filter).select("_id").lean();
  const result = await Session.updateMany({ ...filter, _id: { $in: revoking.map((s) => s._id) } }, { $set: { revokedAt: new Date() } });
  // Phase I-4: the Beryva devices last used with those sessions lose their PIN.
  await revokeBeryvaDevicesForSessions(uid, revoking.map((s) => s._id), { sessionId: currentSessionId });
  return { ok: true, revoked: result.modifiedCount };
}

/** Sign-out: revokes the session the request came from (only if it's really this user's). */
export async function revokeCurrentSession(userId: string | Types.ObjectId, sessionId: string): Promise<void> {
  if (!Types.ObjectId.isValid(sessionId)) return;
  await connectToDatabase();
  await Session.updateOne({ _id: new Types.ObjectId(sessionId), userId: toId(userId), revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } });
  // Phase I-4: logging out locks Beryva (the device itself stays set up).
  await lockSession(toId(userId).toString(), sessionId);
}
