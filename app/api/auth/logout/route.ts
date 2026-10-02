import { Session } from "@/models/Misc";
import { connectToDatabase } from "@/lib/mongodb";
import { getSession, clearSessionCookie } from "@/server/lib/session";
import { jsonOk } from "@/server/lib/api-response";
import { markOffline } from "@/server/services/presence.service";

export async function POST() {
  const session = await getSession();
  if (session) {
    await connectToDatabase();
    await Session.updateOne({ _id: session.sessionId }, { $set: { revokedAt: new Date() } });
    // Phase 9: logging out ends "online" immediately.
    await markOffline(session.userId).catch(() => {});
  }
  await clearSessionCookie();
  return jsonOk({ signedOut: true });
}
