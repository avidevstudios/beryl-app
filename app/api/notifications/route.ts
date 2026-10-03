import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { listNotifications } from "@/server/services/notification.service";
import { notificationsQuerySchema } from "@/validators/inbox";
import { Errors, jsonOk } from "@/server/lib/api-response";

/** Phase 11 — your notifications, newest first, plus the unread count. */
export async function GET(req: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const parsed = notificationsQuerySchema.safeParse({
    cursor: req.nextUrl.searchParams.get("cursor") ?? undefined,
    limit: req.nextUrl.searchParams.get("limit") ?? undefined,
  });
  if (!parsed.success) return Errors.badRequest("Invalid query parameters.");

  return jsonOk(await listNotifications(userId, parsed.data));
}
