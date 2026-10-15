import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { communityDenied, isObjectId, readJson, signedIn } from "@/server/lib/community-route";
import { setModerator } from "@/server/services/community.service";
import { moderatorSchema } from "@/validators/community";

type Params = { params: Promise<{ communityId: string; userId: string }> };

/** Phase C-2: the owner makes a member a moderator, or not. */
export async function PUT(req: NextRequest, props: Params) {
  const userId = await signedIn();
  if (!userId) return Errors.unauthorized();
  const { communityId, userId: targetId } = await props.params;
  if (!isObjectId(communityId) || !isObjectId(targetId)) return Errors.badRequest("Invalid id.");
  const body = await readJson(req, moderatorSchema);
  if (!body.ok) return body.response;
  const result = await setModerator(communityId, userId, targetId, body.data.moderator);
  if (!result.ok) return communityDenied(result);
  return jsonOk({ moderator: body.data.moderator });
}
