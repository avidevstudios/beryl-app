import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { getNotificationPrefs, updateNotificationPrefs } from "@/server/services/settings.service";
import { updateNotificationPrefsSchema } from "@/validators/profile";
import { Errors, jsonOk } from "@/server/lib/api-response";

/** Phase 14 — your per-type notification switches. */
export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  return jsonOk({ prefs: await getNotificationPrefs(userId) });
}

export async function PATCH(req: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const body = await req.json().catch(() => null);
  const parsed = updateNotificationPrefsSchema.safeParse(body);
  if (!parsed.success) return Errors.badRequest("Invalid notification settings.");

  const result = await updateNotificationPrefs(userId, parsed.data);
  if (!result.ok) return Errors.rateLimited(result.resetAt);
  return jsonOk({ prefs: result.prefs });
}
