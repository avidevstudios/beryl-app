import { NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentUserId } from "@/server/lib/session";
import { getFollowingList } from "@/server/services/follow-list.service";
import { Errors, jsonOk } from "@/server/lib/api-response";

const paramsSchema = z.object({ targetUserId: z.string().length(24) });
const querySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().positive().max(50).optional(),
});

export async function GET(req: NextRequest, props: { params: Promise<{ targetUserId: string }> }) {
  const params = await props.params;
  const viewerId = await getCurrentUserId();
  if (!viewerId) return Errors.unauthorized();

  const parsedParams = paramsSchema.safeParse(params);
  if (!parsedParams.success) return Errors.badRequest("Invalid user id.");

  const parsedQuery = querySchema.safeParse({
    cursor: req.nextUrl.searchParams.get("cursor") ?? undefined,
    limit: req.nextUrl.searchParams.get("limit") ?? undefined,
  });
  if (!parsedQuery.success) return Errors.badRequest("Invalid query parameters.");

  const result = await getFollowingList(parsedParams.data.targetUserId, viewerId, {
    cursor: parsedQuery.data.cursor,
    limit: parsedQuery.data.limit,
  });

  if (!result.ok) {
    return Errors.notFound("User");
  }

  return jsonOk(result.page);
}
