import { getCurrentSession } from "@/server/lib/session";
import { revokeOtherSessions } from "@/server/services/session.service";
import { Errors, jsonOk } from "@/server/lib/api-response";

/** Phase 14 — "Log out all other devices". */
export async function POST() {
  const session = await getCurrentSession();
  if (!session) return Errors.unauthorized();

  const result = await revokeOtherSessions(session.userId, session.sessionId);
  if (!result.ok) {
    if (result.reason === "rate_limited") return Errors.rateLimited(result.resetAt);
    return Errors.internal();
  }
  return jsonOk({ revoked: result.revoked });
}
