import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, lockFailure } from "@/server/beryva/http";
import { revokeDevice } from "@/server/beryva/lock/lock.service";
import { keyDeviceParamsSchema } from "@/validators/beryva";

/** Phase I-4: remove a device. Its PIN never works again. */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ deviceId: string }> }) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = keyDeviceParamsSchema.safeParse(await params);
  if (!parsed.success) return jsonError(404, "That device isn't set up for your BitKorra wallet.", "device_unknown");
  const result = await revokeDevice(route.actor, parsed.data.deviceId);
  if (!result.ok) return lockFailure(result);
  return jsonOk({ ok: true });
}
