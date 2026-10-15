import { NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentUserId } from "@/server/lib/session";
import { addGroupMembers, getGroupMembersList } from "@/server/services/group.service";
import { addGroupMembersSchema } from "@/validators/group";
import { Errors, jsonOk } from "@/server/lib/api-response";

const paramsSchema = z.object({ groupId: z.string().length(24) });

export async function GET(_req: NextRequest, props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const parsedParams = paramsSchema.safeParse(params);
  if (!parsedParams.success) return Errors.badRequest("Invalid group id.");

  const result = await getGroupMembersList(parsedParams.data.groupId, userId);
  if (!result.ok) return Errors.notFound("Group");

  return jsonOk({ members: result.members });
}

export async function POST(req: NextRequest, props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const parsedParams = paramsSchema.safeParse(params);
  if (!parsedParams.success) return Errors.badRequest("Invalid group id.");

  const body = await req.json().catch(() => null);
  const parsedBody = addGroupMembersSchema.safeParse(body);
  if (!parsedBody.success) return Errors.badRequest(parsedBody.error.errors[0]?.message ?? "Invalid request.");

  const result = await addGroupMembers(parsedParams.data.groupId, userId, parsedBody.data.memberIds);
  if (!result.ok) return Errors.forbidden(result.reason);

  return jsonOk({
    addedMemberIds: result.addedMemberIds,
    requestedMemberIds: result.requestedMemberIds,
    rejectedMemberIds: result.rejectedMemberIds,
  });
}
