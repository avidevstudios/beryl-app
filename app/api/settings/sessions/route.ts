import { getCurrentSession } from "@/server/lib/session";
import { listSessions } from "@/server/services/session.service";
import { Errors, jsonOk } from "@/server/lib/api-response";

/** Phase 14 — your signed-in devices, the current one marked. */
export async function GET() {
  const session = await getCurrentSession();
  if (!session) return Errors.unauthorized();
  return jsonOk({ sessions: await listSessions(session.userId, session.sessionId) });
}
