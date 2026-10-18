import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, lockFailure, readJson } from "@/server/beryva/http";
import { registerBtcChange } from "@/server/beryva/lock/gate.service";
import { btcChangeSchema } from "@/validators/beryva";

/** Phase I-5: the wallet's Bitcoin change address, with a lock proof that covers it. */
export async function POST(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = btcChangeSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, "That request isn't valid.", "bad_request");
  const result = await registerBtcChange(route.actor, parsed.data);
  if (!result.ok) return lockFailure(result);
  return jsonOk({ ok: true });
}
