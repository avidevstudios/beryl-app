import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { editMessage, deleteMessageForMe, deleteMessageForEveryone } from "@/server/services/message-actions.service";
import { messageIdParamsSchema, editMessageSchema, deleteMessageQuerySchema } from "@/validators/message";
import { Errors, jsonOk, messageActionDenied } from "@/server/lib/api-response";

/** Phase 10 — edit your own text message or caption (within 15 minutes). Works for chats and groups alike. */
export async function PATCH(req: NextRequest, props: { params: Promise<{ messageId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const parsedParams = messageIdParamsSchema.safeParse(params);
  if (!parsedParams.success) return Errors.badRequest("Invalid message id.");

  const body = await req.json().catch(() => null);
  const parsedBody = editMessageSchema.safeParse(body);
  if (!parsedBody.success) return Errors.badRequest(parsedBody.error.errors[0]?.message ?? "Invalid message.");

  const result = await editMessage(parsedParams.data.messageId, userId, parsedBody.data.text);
  if (!result.ok) return messageActionDenied(result);

  return jsonOk({ message: result.message });
}

/** Phase 10 — DELETE ?for=me hides it for you; ?for=everyone deletes it for the whole conversation. */
export async function DELETE(req: NextRequest, props: { params: Promise<{ messageId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const parsedParams = messageIdParamsSchema.safeParse(params);
  if (!parsedParams.success) return Errors.badRequest("Invalid message id.");

  const parsedQuery = deleteMessageQuerySchema.safeParse({ for: req.nextUrl.searchParams.get("for") ?? undefined });
  if (!parsedQuery.success) return Errors.badRequest("Choose who to delete the message for.");

  if (parsedQuery.data.for === "me") {
    const result = await deleteMessageForMe(parsedParams.data.messageId, userId);
    if (!result.ok) return messageActionDenied(result);
    return jsonOk({ deleted: "me" });
  }

  const result = await deleteMessageForEveryone(parsedParams.data.messageId, userId);
  if (!result.ok) return messageActionDenied(result);
  return jsonOk({ deleted: "everyone", message: result.message });
}
