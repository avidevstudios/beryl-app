import { NextRequest } from "next/server";
import { z } from "zod";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, lockFailure } from "@/server/beryva/http";
import { chatPaymentMembers } from "@/server/beryva/send/chat-payments";
import { sendLimited } from "@/server/beryva/send/rate";
import { oid } from "@/server/beryva/lock/lock.service";

const querySchema = z
  .object({ chatId: z.string().regex(/^[0-9a-f]{24}$/i).optional(), groupId: z.string().regex(/^[0-9a-f]{24}$/i).optional() })
  .strict()
  .refine((v) => Boolean(v.chatId) !== Boolean(v.groupId));

/** Phase I-5: who you can pay in this chat, and whether they have a Beryva wallet yet. Members only. */
export async function GET(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = querySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) return jsonError(400, "Pick one chat.", "bad_request");
  const denied = await sendLimited("recipient", route.actor.userId);
  if (denied) return lockFailure(denied);
  const result = await chatPaymentMembers(oid(route.actor.userId), parsed.data);
  if (!result.ok) return jsonError(403, "You're not in that chat.", "not_in_chat");
  return jsonOk({ members: result.members });
}
