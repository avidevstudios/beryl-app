import { NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentUserId } from "@/server/lib/session";
import { markMessagesDelivered } from "@/server/services/message.service";
import { markDeliveredSchema } from "@/validators/message";
import { Errors, jsonOk } from "@/server/lib/api-response";

const paramsSchema = z.object({ chatId: z.string().length(24) });

/** Phase 10 — the client received these messages live but hasn't read them yet (e.g. the tab is in the background). */
export async function POST(req: NextRequest, props: { params: Promise<{ chatId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const parsedParams = paramsSchema.safeParse(params);
  if (!parsedParams.success) return Errors.badRequest("Invalid chat id.");

  const body = await req.json().catch(() => null);
  const parsedBody = markDeliveredSchema.safeParse(body);
  if (!parsedBody.success) return Errors.badRequest("Invalid request.");

  const result = await markMessagesDelivered(parsedParams.data.chatId, userId, parsedBody.data.messageIds);
  if (!result.ok) return Errors.forbidden(result.reason);

  return jsonOk({ delivered: true });
}
