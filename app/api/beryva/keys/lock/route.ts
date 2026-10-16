import { NextRequest } from "next/server";
import { jsonOk } from "@/server/lib/api-response";
import { keyRoute, lockFailure } from "@/server/beryva/http";
import { lockSession } from "@/server/beryva/lock/lock.service";

/** Phase I-4: lock Beryva now (also called by auto-lock). */
export async function POST(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  await lockSession(route.actor.userId, route.actor.sessionId);
  return jsonOk({ ok: true });
}
