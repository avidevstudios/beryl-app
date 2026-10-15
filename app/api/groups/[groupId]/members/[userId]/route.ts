import { NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentUserId } from "@/server/lib/session";
import { removeGroupMember } from "@/server/services/group.service";
import { Errors, jsonOk } from "@/server/lib/api-response";

const paramsSchema = z.object({ groupId: z.string().length(24), userId: z.string().length(24) });

export async function DELETE(_req: NextRequest, props: { params: Promise<{ groupId: string; userId: string }> }) {
  const params = await props.params;
  const actingUserId = await getCurrentUserId();
  if (!actingUserId) return Errors.unauthorized();

  const parsedParams = paramsSchema.safeParse(params);
  if (!parsedParams.success) return Errors.badRequest("Invalid id.");

  const result = await removeGroupMember(parsedParams.data.groupId, actingUserId, parsedParams.data.userId);
  if (!result.allowed) return Errors.forbidden(result.reason);

  return jsonOk({ removed: true });
}
