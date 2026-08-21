import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { createGroup, getUserGroupList } from "@/server/services/group.service";
import { createGroupSchema } from "@/validators/group";
import { paginationQuerySchema } from "@/validators/chat";
import { Errors, jsonOk } from "@/server/lib/api-response";

export async function POST(req: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const body = await req.json().catch(() => null);
  const parsed = createGroupSchema.safeParse(body);
  if (!parsed.success) return Errors.badRequest(parsed.error.errors[0]?.message ?? "Invalid group.");

  const result = await createGroup(userId, parsed.data);
  if (!result.ok) return Errors.badRequest(result.reason);

  return jsonOk(
    {
      groupId: result.groupId,
      addedMemberIds: result.addedMemberIds,
      rejectedMemberIds: result.rejectedMemberIds,
    },
    201
  );
}

export async function GET(req: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const parsedQuery = paginationQuerySchema.safeParse({
    cursor: req.nextUrl.searchParams.get("cursor") ?? undefined,
    limit: req.nextUrl.searchParams.get("limit") ?? undefined,
  });
  if (!parsedQuery.success) return Errors.badRequest("Invalid query parameters.");

  const page = await getUserGroupList(userId, parsedQuery.data);
  return jsonOk(page);
}
