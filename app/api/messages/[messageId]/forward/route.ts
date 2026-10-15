import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { forwardMessage } from "@/server/services/message-actions.service";
import { messageIdParamsSchema, forwardMessageSchema } from "@/validators/message";
import { Errors, jsonOk, messageActionDenied } from "@/server/lib/api-response";

/**
 * Phase 10 — forwards a message to up to 5 chats/groups. The body names
 * only targets; the content (including attachments) is copied server-side
 * from the stored message. Each target reports its own success or reason.
 */
export async function POST(req: NextRequest, props: { params: Promise<{ messageId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const parsedParams = messageIdParamsSchema.safeParse(params);
  if (!parsedParams.success) return Errors.badRequest("Invalid message id.");

  const body = await req.json().catch(() => null);
  const parsedBody = forwardMessageSchema.safeParse(body);
  if (!parsedBody.success) return Errors.badRequest(parsedBody.error.errors[0]?.message ?? "Invalid forward request.");

  const result = await forwardMessage(parsedParams.data.messageId, userId, parsedBody.data.targets);
  if (!result.ok) return messageActionDenied(result);

  return jsonOk({ results: result.results });
}
