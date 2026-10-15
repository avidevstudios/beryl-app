import { NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentUserId } from "@/server/lib/session";
import { sendGroupMessage, getGroupMessages } from "@/server/services/group-message.service";
import { sendGroupMessageSchema } from "@/validators/group";
import { paginationQuerySchema } from "@/validators/chat";
import { Errors, jsonOk, mediaRejected, messageActionDenied } from "@/server/lib/api-response";

const paramsSchema = z.object({ groupId: z.string().length(24) });

export async function POST(req: NextRequest, props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  const senderId = await getCurrentUserId();
  if (!senderId) return Errors.unauthorized();

  const parsedParams = paramsSchema.safeParse(params);
  if (!parsedParams.success) return Errors.badRequest("Invalid group id.");

  const body = await req.json().catch(() => null);
  const parsedBody = sendGroupMessageSchema.safeParse(body);
  if (!parsedBody.success) return Errors.badRequest(parsedBody.error.errors[0]?.message ?? "Invalid message.");

  const result = await sendGroupMessage(parsedParams.data.groupId, senderId, parsedBody.data);
  if (!result.ok) {
    if (result.reason === "invalid_attachment") return mediaRejected(result.attachmentReason);
    return messageActionDenied(result);
  }

  return jsonOk({ message: result.message }, 201);
}

export async function GET(req: NextRequest, props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  const viewerId = await getCurrentUserId();
  if (!viewerId) return Errors.unauthorized();

  const parsedParams = paramsSchema.safeParse(params);
  if (!parsedParams.success) return Errors.badRequest("Invalid group id.");

  const parsedQuery = paginationQuerySchema.safeParse({
    cursor: req.nextUrl.searchParams.get("cursor") ?? undefined,
    limit: req.nextUrl.searchParams.get("limit") ?? undefined,
  });
  if (!parsedQuery.success) return Errors.badRequest("Invalid query parameters.");

  const result = await getGroupMessages(parsedParams.data.groupId, viewerId, parsedQuery.data);
  if (!result.ok) return Errors.forbidden(result.reason);

  return jsonOk(result.page);
}
