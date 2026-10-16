import { NextRequest } from "next/server";
import { jsonOk } from "@/server/lib/api-response";
import { keyRoute, lockFailure } from "@/server/beryva/http";
import { getKeyStatus, isDeviceId, limited } from "@/server/beryva/lock/lock.service";

/** Phase I-4: the in-app wallet's state for this session and (if the browser says which) this device. */
export async function GET(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const denied = await limited("keysStatus", route.actor.userId);
  if (denied) return lockFailure(denied);
  const deviceId = req.nextUrl.searchParams.get("deviceId");
  return jsonOk({ status: await getKeyStatus(route.actor, isDeviceId(deviceId) ? deviceId : null) });
}
