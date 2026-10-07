import { getCurrentUserId } from "@/server/lib/session";
import { listBlockedUsers } from "@/server/services/block.service";
import { Errors, jsonOk } from "@/server/lib/api-response";

/** Phase 14 — the people you've blocked. */
export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  return jsonOk({ users: await listBlockedUsers(userId) });
}
