import { NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentUserId } from "@/server/lib/session";
import { getGroupMembership } from "@/server/services/group-permission.service";
import { publishGroupTyping } from "@/server/services/group-message.service";
import { groupTypingSchema } from "@/validators/group";
import { Errors, jsonOk } from "@/server/lib/api-response";

const paramsSchema = z.object({ groupId: z.string().length(24) });

export async function POST(req: NextRequest, props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const parsedParams = paramsSchema.safeParse(params);
  if (!parsedParams.success) return Errors.badRequest("Invalid group id.");

  const body = await req.json().catch(() => null);
  const parsedBody = groupTypingSchema.safeParse(body);
  if (!parsedBody.success) return Errors.badRequest("Invalid request.");

  const membership = await getGroupMembership(parsedParams.data.groupId, userId);
  if (!membership.isMember) return Errors.forbidden("not_member");

  await publishGroupTyping(parsedParams.data.groupId, userId, parsedBody.data.isTyping);

  return jsonOk({ sent: true });
}
