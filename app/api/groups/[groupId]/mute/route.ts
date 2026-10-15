import { NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentUserId } from "@/server/lib/session";
import { setConversationMuted } from "@/server/services/inbox.service";
import { muteSchema } from "@/validators/inbox";
import { Errors, jsonOk } from "@/server/lib/api-response";

const paramsSchema = z.object({ groupId: z.string().length(24) });

/** Phase 11 — mute/unmute this group for the signed-in user only. Unread still counts; notifications stop. */
export async function PUT(req: NextRequest, props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const parsedParams = paramsSchema.safeParse(params);
  if (!parsedParams.success) return Errors.badRequest("Invalid group id.");

  const body = await req.json().catch(() => null);
  const parsedBody = muteSchema.safeParse(body);
  if (!parsedBody.success) return Errors.badRequest("Invalid request.");

  const result = await setConversationMuted(userId, "group", parsedParams.data.groupId, parsedBody.data.muted);
  if (!result.ok) return Errors.forbidden(result.reason);

  return jsonOk({ isMuted: result.isMuted });
}
