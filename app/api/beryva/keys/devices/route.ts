import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, lockFailure, readJson } from "@/server/beryva/http";
import { checkGrant, listDevices, registerDevice } from "@/server/beryva/lock/lock.service";
import { registerDeviceSchema } from "@/validators/beryva";

/** Phase I-4: this wallet's devices (unlocked only). */
export async function GET(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  if (!(await checkGrant(route.actor.userId, route.actor.sessionId))) return lockFailure({ ok: false, reason: "locked" });
  return jsonOk({ devices: await listDevices(route.actor.userId) });
}

/** Phase I-4: this browser joins the wallet as a device (new wallet, new device or restore). */
export async function POST(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = registerDeviceSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "That request isn't valid.", "bad_request");
  const result = await registerDevice(route.actor, parsed.data);
  if (!result.ok) return lockFailure(result);
  return jsonOk({ deviceId: result.deviceId }, 201);
}
