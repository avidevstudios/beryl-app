import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, lockFailure, readJson } from "@/server/beryva/http";
import { authenticatePasskey } from "@/server/beryva/lock/passkey.service";
import { passkeyAuthenticateSchema } from "@/validators/beryva";

/** Phase I-4: use a passkey (unlock, or a fresh check that needs the wallet). */
export async function POST(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = passkeyAuthenticateSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "That request isn't valid.", "bad_request");
  const result = await authenticatePasskey(route.actor, parsed.data as never);
  if (!result.ok) return lockFailure(result);
  const { ok: _ok, ...rest } = result;
  return jsonOk(rest);
}
