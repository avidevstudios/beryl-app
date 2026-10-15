import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { toggleReaction } from "@/server/services/message-actions.service";
import { messageIdParamsSchema, reactionSchema } from "@/validators/message";
import { Errors, jsonOk, messageActionDenied } from "@/server/lib/api-response";

/** Phase 10 — toggles your reaction: the same emoji again removes it, a different one replaces it. */
export async function POST(req: NextRequest, props: { params: Promise<{ messageId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const parsedParams = messageIdParamsSchema.safeParse(params);
  if (!parsedParams.success) return Errors.badRequest("Invalid message id.");

  const body = await req.json().catch(() => null);
  const parsedBody = reactionSchema.safeParse(body);
  if (!parsedBody.success) return Errors.badRequest("That reaction isn't available.");

  const result = await toggleReaction(parsedParams.data.messageId, userId, parsedBody.data.emoji);
  if (!result.ok) return messageActionDenied(result);

  return jsonOk({ messageId: result.messageId, reactions: result.reactions });
}
