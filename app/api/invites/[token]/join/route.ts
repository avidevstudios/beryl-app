import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { joinGroupByLink } from "@/server/services/group-invite.service";
import { inviteTokenParamsSchema } from "@/validators/group";
import { Errors, jsonOk, groupJoinDenied } from "@/server/lib/api-response";

/** Phase 12 — joins by link, or sends a join request when the group approves new members. Rate-limited. */
export async function POST(_req: NextRequest, props: { params: Promise<{ token: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = inviteTokenParamsSchema.safeParse(params);
  if (!parsed.success) return groupJoinDenied({ reason: "invalid_link" });

  const result = await joinGroupByLink(parsed.data.token, userId);
  if (!result.ok) return groupJoinDenied(result);
  return jsonOk({ status: result.status, groupId: result.groupId });
}
