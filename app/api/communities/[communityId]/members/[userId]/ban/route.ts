import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { communityDenied, isObjectId, signedIn } from "@/server/lib/community-route";
import { banMember, unbanMember } from "@/server/services/community.service";

type Params = { params: Promise<{ communityId: string; userId: string }> };

/** Phase C-2: a moderator bans someone from the community. */
export async function POST(_req: NextRequest, props: Params) {
  const userId = await signedIn();
  if (!userId) return Errors.unauthorized();
  const { communityId, userId: targetId } = await props.params;
  if (!isObjectId(communityId) || !isObjectId(targetId)) return Errors.badRequest("Invalid id.");
  const result = await banMember(communityId, userId, targetId);
  if (!result.ok) return communityDenied(result);
  return jsonOk({ banned: true });
}

/** Phase C-2: a moderator lifts a ban. */
export async function DELETE(_req: NextRequest, props: Params) {
  const userId = await signedIn();
  if (!userId) return Errors.unauthorized();
  const { communityId, userId: targetId } = await props.params;
  if (!isObjectId(communityId) || !isObjectId(targetId)) return Errors.badRequest("Invalid id.");
  const result = await unbanMember(communityId, userId, targetId);
  if (!result.ok) return communityDenied(result);
  return jsonOk({ banned: false });
}
