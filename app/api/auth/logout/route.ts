import { getSession, clearSessionCookie } from "@/server/lib/session";
import { jsonOk } from "@/server/lib/api-response";
import { markOffline } from "@/server/services/presence.service";
import { revokeCurrentSession } from "@/server/services/session.service";

export async function POST() {
  const session = await getSession();
  if (session) {
    // Phase 14: the session row is revoked, so this token is refused everywhere from now on.
    await revokeCurrentSession(session.userId, session.sessionId);
    // Phase 9: logging out ends "online" immediately.
    await markOffline(session.userId).catch(() => {});
  }
  await clearSessionCookie();
  return jsonOk({ signedOut: true });
}
