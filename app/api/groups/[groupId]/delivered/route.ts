import { NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentUserId } from "@/server/lib/session";
import { markGroupMessagesDelivered } from "@/server/services/group-message.service";
import { markDeliveredSchema } from "@/validators/message";
import { Errors, jsonOk } from "@/server/lib/api-response";

const paramsSchema = z.object({ groupId: z.string().length(24) });

/** Phase 10 — group counterpart of /api/chats/[chatId]/delivered. */
export async function POST(req: NextRequest, props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const parsedParams = paramsSchema.safeParse(params);
  if (!parsedParams.success) return Errors.badRequest("Invalid group id.");

  const body = await req.json().catch(() => null);
  const parsedBody = markDeliveredSchema.safeParse(body);
  if (!parsedBody.success) return Errors.badRequest("Invalid request.");

  const result = await markGroupMessagesDelivered(parsedParams.data.groupId, userId, parsedBody.data.messageIds);
  if (!result.ok) return Errors.forbidden(result.reason);

  return jsonOk({ delivered: true });
}
