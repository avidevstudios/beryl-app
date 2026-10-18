import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, lockFailure, readJson } from "@/server/beryva/http";
import { getSendSettings, setSendByUsername } from "@/server/beryva/send/recipients";
import { checkGrant, getWallet } from "@/server/beryva/lock/lock.service";
import { sendLimited } from "@/server/beryva/send/rate";
import { sendSettingsSchema } from "@/validators/beryva";

/** Phase I-5: "Let people send to me by username" (on by default). */
export async function GET(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const denied = await sendLimited("read", route.actor.userId);
  if (denied) return lockFailure(denied);
  return jsonOk({ settings: await getSendSettings(route.actor.userId) });
}

/** Changing it needs the Wallet area unlocked, like everything else in Beryva security. */
export async function PATCH(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = sendSettingsSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, "That setting isn't valid.", "bad_request");
  if ((await getWallet(route.actor.userId)) && !(await checkGrant(route.actor.userId, route.actor.sessionId))) return lockFailure({ ok: false, reason: "locked" });
  const result = await setSendByUsername(route.actor, parsed.data.sendByUsername);
  if (!result.ok) return lockFailure(result);
  return jsonOk({ settings: { sendByUsername: result.sendByUsername } });
}
