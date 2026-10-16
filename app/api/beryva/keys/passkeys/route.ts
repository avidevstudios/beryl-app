import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, lockFailure, readJson } from "@/server/beryva/http";
import { checkGrant } from "@/server/beryva/lock/lock.service";
import { listPasskeys, registerPasskey } from "@/server/beryva/lock/passkey.service";
import { passkeyRegisterSchema } from "@/validators/beryva";

/** Phase I-4: this wallet's passkeys (unlocked only). */
export async function GET(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  if (!(await checkGrant(route.actor.userId, route.actor.sessionId))) return lockFailure({ ok: false, reason: "locked" });
  return jsonOk({ passkeys: await listPasskeys(route.actor.userId) });
}

/** Phase I-4: add a passkey (right after setup or a fresh lock check). */
export async function POST(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = passkeyRegisterSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "That request isn't valid.", "bad_request");
  const result = await registerPasskey(route.actor, parsed.data as never);
  if (!result.ok) return lockFailure(result);
  return jsonOk({ passkey: result.passkey }, 201);
}
