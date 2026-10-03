import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { getInbox } from "@/server/services/inbox.service";
import { inboxQuerySchema } from "@/validators/inbox";
import { Errors, jsonOk } from "@/server/lib/api-response";

/** Phase 11 — the unified chats list (private chats + groups), with ?filter=all|unread|groups and ?q= name search. */
export async function GET(req: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const params = req.nextUrl.searchParams;
  const parsed = inboxQuerySchema.safeParse({
    filter: params.get("filter") ?? undefined,
    q: params.get("q") ?? undefined,
    cursor: params.get("cursor") ?? undefined,
    limit: params.get("limit") ?? undefined,
  });
  if (!parsed.success) return Errors.badRequest("Invalid query parameters.");

  return jsonOk(await getInbox(userId, parsed.data));
}
