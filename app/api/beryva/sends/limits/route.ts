import { NextRequest } from "next/server";
import { jsonOk } from "@/server/lib/api-response";
import { keyRoute, lockFailure } from "@/server/beryva/http";
import { sendLimitsView } from "@/server/beryva/send/send.service";
import { sendLimited } from "@/server/beryva/send/rate";

/** Phase I-5: the per-send and daily limits for each asset, and what's left today. */
export async function GET(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const denied = await sendLimited("read", route.actor.userId);
  if (denied) return lockFailure(denied);
  return jsonOk({ limits: await sendLimitsView(route.actor.userId) });
}
