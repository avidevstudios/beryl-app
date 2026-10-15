import { NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentUserId } from "@/server/lib/session";
import { leaveGroup } from "@/server/services/group.service";
import { Errors, jsonOk } from "@/server/lib/api-response";

const paramsSchema = z.object({ groupId: z.string().length(24) });

export async function POST(_req: NextRequest, props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const parsedParams = paramsSchema.safeParse(params);
  if (!parsedParams.success) return Errors.badRequest("Invalid group id.");

  const result = await leaveGroup(parsedParams.data.groupId, userId);
  if (!result.ok) return Errors.forbidden(result.reason);

  return jsonOk({ left: true, groupDeleted: result.groupDeleted });
}
