import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { getMessageInfo } from "@/server/services/message-actions.service";
import { messageIdParamsSchema } from "@/validators/message";
import { Errors, jsonOk, messageActionDenied } from "@/server/lib/api-response";

/** Phase 10 — delivered/read details for your own message. */
export async function GET(_req: NextRequest, props: { params: Promise<{ messageId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const parsedParams = messageIdParamsSchema.safeParse(params);
  if (!parsedParams.success) return Errors.badRequest("Invalid message id.");

  const result = await getMessageInfo(parsedParams.data.messageId, userId);
  if (!result.ok) return messageActionDenied(result);

  return jsonOk(result.info);
}
