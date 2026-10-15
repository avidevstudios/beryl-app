import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { communityDenied, isObjectId, signedIn } from "@/server/lib/community-route";
import { removeMember } from "@/server/services/community.service";

type Params = { params: Promise<{ communityId: string; userId: string }> };

/** Phase C-2: a moderator removes a member (they may join again). */
export async function POST(_req: NextRequest, props: Params) {
  const userId = await signedIn();
  if (!userId) return Errors.unauthorized();
  const { communityId, userId: targetId } = await props.params;
  if (!isObjectId(communityId) || !isObjectId(targetId)) return Errors.badRequest("Invalid id.");
  const result = await removeMember(communityId, userId, targetId);
  if (!result.ok) return communityDenied(result);
  return jsonOk({ removed: true });
}
