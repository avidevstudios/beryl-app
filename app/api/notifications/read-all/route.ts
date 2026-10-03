import { getCurrentUserId } from "@/server/lib/session";
import { markAllNotificationsRead } from "@/server/services/notification.service";
import { Errors, jsonOk } from "@/server/lib/api-response";

/** Phase 11 — marks all your notifications read. Rate-limited. */
export async function POST() {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const result = await markAllNotificationsRead(userId);
  if (!result.ok) return Errors.rateLimited(result.resetAt);
  return jsonOk({ read: true });
}
