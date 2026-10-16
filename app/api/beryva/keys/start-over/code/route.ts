import { NextRequest } from "next/server";
import { jsonOk } from "@/server/lib/api-response";
import { keyRoute, lockFailure } from "@/server/beryva/http";
import { sendStartOverCode } from "@/server/beryva/lock/start-over.service";

/** Phase I-4: email the code that confirms starting over. */
export async function POST(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const result = await sendStartOverCode(route.actor);
  if (!result.ok) return lockFailure(result);
  return jsonOk({ ok: true });
}
