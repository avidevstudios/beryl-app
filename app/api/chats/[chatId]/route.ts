import { NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentUserId } from "@/server/lib/session";
import { getChatMetadata } from "@/server/services/chat.service";
import { Errors, jsonOk } from "@/server/lib/api-response";

const paramsSchema = z.object({ chatId: z.string().length(24) });

export async function GET(_req: NextRequest, props: { params: Promise<{ chatId: string }> }) {
  const params = await props.params;
  const viewerId = await getCurrentUserId();
  if (!viewerId) return Errors.unauthorized();

  const parsedParams = paramsSchema.safeParse(params);
  if (!parsedParams.success) return Errors.badRequest("Invalid chat id.");

  const result = await getChatMetadata(parsedParams.data.chatId, viewerId);
  if (!result.ok) return Errors.notFound("Chat");

  return jsonOk(result.metadata);
}
