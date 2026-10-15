import { NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentUserId } from "@/server/lib/session";
import { markMessagesRead } from "@/server/services/message.service";
import { Errors, jsonOk } from "@/server/lib/api-response";

const paramsSchema = z.object({ chatId: z.string().length(24) });

export async function POST(_req: NextRequest, props: { params: Promise<{ chatId: string }> }) {
  const params = await props.params;
  const viewerId = await getCurrentUserId();
  if (!viewerId) return Errors.unauthorized();

  const parsedParams = paramsSchema.safeParse(params);
  if (!parsedParams.success) return Errors.badRequest("Invalid chat id.");

  const result = await markMessagesRead(parsedParams.data.chatId, viewerId);
  if (!result.ok) return Errors.forbidden(result.reason);

  return jsonOk({ read: true });
}
