import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { rateLimiter } from "@/server/lib/rate-limit";
import { DEFAULT_NOTIFICATION_PREFS, NOTIFICATION_PREF_KEYS, type NotificationPrefs } from "@/lib/notification-prefs";

/**
 * Phase 14 — shared pieces of Settings: one rate limit for every settings
 * change (profile, privacy, photos, notification switches, blocks), and the
 * notification switches themselves. A user only ever reads or writes their
 * own settings — every function takes the signed-in userId and nothing else.
 */

export const SETTINGS_RATE_LIMIT = { limit: 30, windowSeconds: 10 * 60 };

export type SettingsRateLimit = { ok: true } | { ok: false; reason: "rate_limited"; resetAt: Date };

function toId(id: string | Types.ObjectId): Types.ObjectId {
  return typeof id === "string" ? new Types.ObjectId(id) : id;
}

export async function consumeSettingsRateLimit(userId: string | Types.ObjectId): Promise<SettingsRateLimit> {
  const result = await rateLimiter.consume(`settings:${toId(userId)}`, SETTINGS_RATE_LIMIT.limit, SETTINGS_RATE_LIMIT.windowSeconds);
  return result.allowed ? { ok: true } : { ok: false, reason: "rate_limited", resetAt: result.resetAt };
}

export async function getNotificationPrefs(userId: string | Types.ObjectId): Promise<NotificationPrefs> {
  await connectToDatabase();
  const user = await User.findById(toId(userId)).select("notificationPrefs").lean();
  const stored = user?.notificationPrefs ?? {};
  return Object.fromEntries(NOTIFICATION_PREF_KEYS.map((key) => [key, stored[key] ?? DEFAULT_NOTIFICATION_PREFS[key]])) as NotificationPrefs;
}

export type UpdateNotificationPrefsResult = { ok: true; prefs: NotificationPrefs } | { ok: false; reason: "rate_limited"; resetAt: Date };

export async function updateNotificationPrefs(
  userId: string | Types.ObjectId,
  changes: Partial<NotificationPrefs>
): Promise<UpdateNotificationPrefsResult> {
  const limit = await consumeSettingsRateLimit(userId);
  if (!limit.ok) return limit;
  await connectToDatabase();
  const update: Record<string, boolean> = {};
  for (const key of NOTIFICATION_PREF_KEYS) {
    if (typeof changes[key] === "boolean") update[`notificationPrefs.${key}`] = changes[key]!;
  }
  if (Object.keys(update).length > 0) await User.updateOne({ _id: toId(userId) }, { $set: update });
  return { ok: true, prefs: await getNotificationPrefs(userId) };
}
