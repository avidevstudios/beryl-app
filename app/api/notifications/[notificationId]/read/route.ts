import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { markNotificationRead } from "@/server/services/notification.service";
import { notificationIdParamsSchema } from "@/validators/inbox";
import { Errors, jsonOk } from "@/server/lib/api-response";

/** Phase 11 — marks one of YOUR notifications read (someone else's id is a 404). Rate-limited. */
export async function POST(_req: NextRequest, props: { params: Promise<{ notificationId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const parsed = notificationIdParamsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid notification id.");

  const result = await markNotificationRead(userId, parsed.data.notificationId);
  if (!result.ok) {
    if (result.reason === "rate_limited") return Errors.rateLimited(result.resetAt);
    return Errors.notFound("Notification");
  }
  return jsonOk({ read: true });
}
