import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, lockFailure, readJson } from "@/server/beryva/http";
import { inviteToBeryva } from "@/server/beryva/send/chat-payments";
import { sendLimited } from "@/server/beryva/send/rate";
import { oid } from "@/server/beryva/lock/lock.service";
import { inviteSchema } from "@/validators/beryva";

/** Phase I-5: the other person has no Beryva wallet yet: send them an invite in this chat (an ordinary message). */
export async function POST(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = inviteSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, "Pick one chat.", "bad_request");
  const denied = await sendLimited("invite", route.actor.userId);
  if (denied) return lockFailure(denied);
  const result = await inviteToBeryva(oid(route.actor.userId), parsed.data);
  if (!result.ok) {
    return result.reason === "not_in_chat"
      ? jsonError(403, "You're not in that chat.", "not_in_chat")
      : jsonError(403, "You can't send messages in this chat right now.", "cannot_message");
  }
  return jsonOk({ ok: true });
}
