/**
 * Phase 9 presence timing — client-safe (shared by the heartbeat hook and
 * the server). A user is "online" while their last heartbeat is newer than
 * ONLINE_THRESHOLD_MS; the client pings every HEARTBEAT_INTERVAL_MS while
 * the tab is visible, so one missed ping doesn't flip them offline.
 */
export const HEARTBEAT_INTERVAL_MS = 45_000;
export const ONLINE_THRESHOLD_MS = 90_000;

export function isWithinOnlineWindow(lastSeenAt: Date | string | null | undefined, now: number = Date.now()): boolean {
  if (!lastSeenAt) return false;
  const t = typeof lastSeenAt === "string" ? Date.parse(lastSeenAt) : lastSeenAt.getTime();
  return Number.isFinite(t) && now - t <= ONLINE_THRESHOLD_MS;
}

/** "last seen 5 min ago" / "last seen yesterday at 9:41 PM" style label for headers. */
export function formatLastSeen(lastSeenAt: string, now: number = Date.now()): string {
  const t = Date.parse(lastSeenAt);
  const diffMin = Math.floor((now - t) / 60_000);
  if (diffMin < 1) return "last seen just now";
  if (diffMin < 60) return `last seen ${diffMin} min ago`;
  const date = new Date(t);
  const time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const today = new Date(now);
  if (date.toDateString() === today.toDateString()) return `last seen today at ${time}`;
  const yesterday = new Date(now - 24 * 60 * 60 * 1000);
  if (date.toDateString() === yesterday.toDateString()) return `last seen yesterday at ${time}`;
  return `last seen ${date.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
}
