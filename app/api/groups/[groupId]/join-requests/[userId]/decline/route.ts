import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { declineJoinRequest } from "@/server/services/group-invite.service";
import { joinRequestParamsSchema } from "@/validators/group";
import { Errors, jsonOk, groupJoinDenied } from "@/server/lib/api-response";

/** Phase 12 — declines a pending join request (admins only). Silent: the requester isn't notified. */
export async function POST(_req: NextRequest, props: { params: Promise<{ groupId: string; userId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = joinRequestParamsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid id.");

  const result = await declineJoinRequest(parsed.data.groupId, userId, parsed.data.userId);
  if (!result.ok) return groupJoinDenied(result);
  return jsonOk({ declined: true });
}
