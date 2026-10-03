import { getCurrentUserId } from "@/server/lib/session";
import { getUnreadNotificationCount } from "@/server/services/notification.service";
import { Errors, jsonOk } from "@/server/lib/api-response";

/** Phase 11 — the bell's badge. */
export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  return jsonOk({ unreadCount: await getUnreadNotificationCount(userId) });
}
