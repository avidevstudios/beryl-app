import { NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentUserId } from "@/server/lib/session";
import { getGroupInfo, updateGroupAvatar } from "@/server/services/group.service";
import { groupAvatarSchema } from "@/validators/media";
import { Errors, jsonOk, mediaRejected } from "@/server/lib/api-response";

const paramsSchema = z.object({ groupId: z.string().length(24) });

/**
 * Phase 7 — sets the group avatar from an asset the client already uploaded
 * directly to Cloudinary (via /api/uploads/sign with purpose
 * "group_avatar"). Authorized by canChangeGroupInfo; the asset is verified
 * with Cloudinary before its URL is persisted. Returns the updated GroupInfo,
 * same as PATCH /api/groups/[groupId].
 */
export async function PUT(req: NextRequest, props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const parsedParams = paramsSchema.safeParse(params);
  if (!parsedParams.success) return Errors.badRequest("Invalid group id.");

  const body = await req.json().catch(() => null);
  const parsedBody = groupAvatarSchema.safeParse(body);
  if (!parsedBody.success) return Errors.badRequest(parsedBody.error.errors[0]?.message ?? "Invalid avatar.");

  const result = await updateGroupAvatar(parsedParams.data.groupId, userId, parsedBody.data.asset);
  if (!result.ok) {
    if (result.reason === "invalid_attachment") return mediaRejected(result.attachmentReason);
    return Errors.forbidden(result.reason);
  }

  const info = await getGroupInfo(parsedParams.data.groupId, userId);
  if (!info.ok) return Errors.internal();

  return jsonOk(info.info);
}
