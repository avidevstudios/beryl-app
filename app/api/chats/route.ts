import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { findOrCreateChat, getUserChatList } from "@/server/services/chat.service";
import { createChatSchema, paginationQuerySchema } from "@/validators/chat";
import { Errors, jsonOk } from "@/server/lib/api-response";

export async function POST(req: NextRequest) {
  const viewerId = await getCurrentUserId();
  if (!viewerId) return Errors.unauthorized();

  const body = await req.json().catch(() => null);
  const parsed = createChatSchema.safeParse(body);
  if (!parsed.success) return Errors.badRequest(parsed.error.errors[0]?.message ?? "Invalid request.");

  const result = await findOrCreateChat(viewerId, parsed.data.userId);
  if (!result.ok) return Errors.forbidden(result.reason);

  return jsonOk({ chatId: result.chatId });
}

export async function GET(req: NextRequest) {
  const viewerId = await getCurrentUserId();
  if (!viewerId) return Errors.unauthorized();

  const parsedQuery = paginationQuerySchema.safeParse({
    cursor: req.nextUrl.searchParams.get("cursor") ?? undefined,
    limit: req.nextUrl.searchParams.get("limit") ?? undefined,
  });
  if (!parsedQuery.success) return Errors.badRequest("Invalid query parameters.");

  const page = await getUserChatList(viewerId, parsedQuery.data);
  return jsonOk(page);
}
