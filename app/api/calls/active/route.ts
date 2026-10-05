import { getCurrentUserId } from "@/server/lib/session";
import { getActiveCall } from "@/server/services/call.service";
import { Errors, jsonOk } from "@/server/lib/api-response";

/** Phase 12b — your ringing/accepted call, if any (a freshly opened tab rings for an incoming call). */
export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  return jsonOk({ call: await getActiveCall(userId) });
}
