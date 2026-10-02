import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { isWithinOnlineWindow } from "@/lib/presence-config";

/**
 * Phase 9 — heartbeat presence. No global presence broadcast: the client
 * pings POST /api/presence/heartbeat while the app is open and visible,
 * and the server just records it. "Online" is derived at read time
 * (isOnline flag AND a heartbeat within ONLINE_THRESHOLD_MS), so a closed
 * laptop goes offline on its own even if the tab-close beacon never ran.
 * Who may SEE presence is decided by relationship.service's
 * resolveCanSeePresence, applied by each read path (chat list, chat
 * header, personal profile).
 */

function toId(id: string | Types.ObjectId): Types.ObjectId {
  return typeof id === "string" ? new Types.ObjectId(id) : id;
}

export async function recordHeartbeat(userId: string | Types.ObjectId, now: Date = new Date()): Promise<void> {
  await connectToDatabase();
  await User.updateOne({ _id: toId(userId) }, { $set: { isOnline: true, lastSeenAt: now } }, { timestamps: false });
}

/** Tab close (sendBeacon) and logout — ends "online" immediately instead of waiting out the threshold. */
export async function markOffline(userId: string | Types.ObjectId, now: Date = new Date()): Promise<void> {
  await connectToDatabase();
  await User.updateOne({ _id: toId(userId) }, { $set: { isOnline: false, lastSeenAt: now } }, { timestamps: false });
}

export interface PresenceView {
  /** null = hidden from this viewer (privacy), not "unknown". */
  isOnline: boolean | null;
  lastSeenAt: string | null;
}

export const HIDDEN_PRESENCE: PresenceView = { isOnline: null, lastSeenAt: null };

/** Converts a user's stored presence fields into what a permitted viewer sees. */
export function toPresenceView(
  user: { isOnline?: boolean; lastSeenAt?: Date | null },
  allowed: boolean,
  now: number = Date.now()
): PresenceView {
  if (!allowed) return HIDDEN_PRESENCE;
  return {
    isOnline: Boolean(user.isOnline) && isWithinOnlineWindow(user.lastSeenAt ?? null, now),
    lastSeenAt: user.lastSeenAt ? user.lastSeenAt.toISOString() : null,
  };
}
