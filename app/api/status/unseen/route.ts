import { getCurrentUserId } from "@/server/lib/session";
import { countUnseenStatusAuthors } from "@/server/services/status.service";
import { Errors, jsonOk } from "@/server/lib/api-response";

/** Phase 13a — the nav dot: how many people have statuses you haven't opened. */
export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  return jsonOk({ count: await countUnseenStatusAuthors(userId) });
}
