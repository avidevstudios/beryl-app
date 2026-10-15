import { NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentUserId } from "@/server/lib/session";
import { getGroupInfo, updateGroupInfo, deleteGroup } from "@/server/services/group.service";
import { updateGroupSchema } from "@/validators/group";
import { Errors, jsonOk } from "@/server/lib/api-response";

const paramsSchema = z.object({ groupId: z.string().length(24) });

export async function GET(_req: NextRequest, props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const parsedParams = paramsSchema.safeParse(params);
  if (!parsedParams.success) return Errors.badRequest("Invalid group id.");

  const result = await getGroupInfo(parsedParams.data.groupId, userId);
  if (!result.ok) return Errors.notFound("Group");

  return jsonOk(result.info);
}

export async function PATCH(req: NextRequest, props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const parsedParams = paramsSchema.safeParse(params);
  if (!parsedParams.success) return Errors.badRequest("Invalid group id.");

  const body = await req.json().catch(() => null);
  const parsedBody = updateGroupSchema.safeParse(body);
  if (!parsedBody.success) return Errors.badRequest(parsedBody.error.errors[0]?.message ?? "Invalid update.");

  const result = await updateGroupInfo(parsedParams.data.groupId, userId, parsedBody.data);
  if (!result.allowed) return Errors.forbidden(result.reason);

  const info = await getGroupInfo(parsedParams.data.groupId, userId);
  if (!info.ok) return Errors.internal();

  return jsonOk(info.info);
}

export async function DELETE(_req: NextRequest, props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const parsedParams = paramsSchema.safeParse(params);
  if (!parsedParams.success) return Errors.badRequest("Invalid group id.");

  const result = await deleteGroup(parsedParams.data.groupId, userId);
  if (!result.allowed) return Errors.forbidden(result.reason);

  return jsonOk({ deleted: true });
}
