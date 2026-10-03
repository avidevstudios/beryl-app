import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { getInvitePreview } from "@/server/services/group-invite.service";
import { inviteTokenParamsSchema } from "@/validators/group";
import { Errors, jsonOk, groupJoinDenied } from "@/server/lib/api-response";

/** Phase 12 — what an invite link leads to: group name, avatar and member count only. Rate-limited. */
export async function GET(_req: NextRequest, { params }: { params: { token: string } }) {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = inviteTokenParamsSchema.safeParse(params);
  if (!parsed.success) return groupJoinDenied({ reason: "invalid_link" });

  const result = await getInvitePreview(parsed.data.token, userId);
  if (!result.ok) return groupJoinDenied(result);
  return jsonOk({ preview: result.preview });
}
