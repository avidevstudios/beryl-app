import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { communityDenied, isObjectId, readJson, signedIn } from "@/server/lib/community-route";
import { answerJoinRequest } from "@/server/services/community.service";
import { answerRequestSchema } from "@/validators/community";

type Params = { params: Promise<{ communityId: string; userId: string }> };

/** Phase C-2: a moderator approves or declines a join request. */
export async function POST(req: NextRequest, props: Params) {
  const userId = await signedIn();
  if (!userId) return Errors.unauthorized();
  const { communityId, userId: targetId } = await props.params;
  if (!isObjectId(communityId) || !isObjectId(targetId)) return Errors.badRequest("Invalid id.");
  const body = await readJson(req, answerRequestSchema);
  if (!body.ok) return body.response;
  const result = await answerJoinRequest(communityId, userId, targetId, body.data.approve);
  if (!result.ok) return communityDenied(result);
  return jsonOk({ approved: body.data.approve });
}
