import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, lockFailure, readJson } from "@/server/beryva/http";
import { passkeyAuthenticationOptions, passkeyRegistrationOptions } from "@/server/beryva/lock/passkey.service";
import { passkeyOptionsSchema } from "@/validators/beryva";

/** Phase I-4: WebAuthn options to add a passkey or to use one. */
export async function POST(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = passkeyOptionsSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "That request isn't valid.", "bad_request");
  const result =
    parsed.data.kind === "register"
      ? await passkeyRegistrationOptions(route.actor)
      : await passkeyAuthenticationOptions(route.actor, { intent: parsed.data.intent, deviceId: parsed.data.deviceId, sendId: parsed.data.sendId });
  if (!result.ok) return lockFailure(result);
  const { ok: _ok, ...rest } = result;
  return jsonOk(rest);
}
