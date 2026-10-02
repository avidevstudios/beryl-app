import { getCurrentUserId } from "@/server/lib/session";
import { markOffline } from "@/server/services/presence.service";
import { Errors, jsonOk } from "@/server/lib/api-response";

/** Phase 9 — sent with navigator.sendBeacon on tab close / page hide, so "online" ends immediately. */
export async function POST() {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  await markOffline(userId);
  return jsonOk({ ok: true });
}
