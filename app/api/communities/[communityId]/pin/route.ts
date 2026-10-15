import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { communityDenied, isObjectId, readJson, signedIn } from "@/server/lib/community-route";
import { setPinned } from "@/server/services/community-post.service";
import { pinSchema } from "@/validators/community";

type Params = { params: Promise<{ communityId: string }> };

/** Phase C-2: a moderator pins a post to the top (null unpins). */
export async function PUT(req: NextRequest, props: Params) {
  const userId = await signedIn();
  if (!userId) return Errors.unauthorized();
  const { communityId } = await props.params;
  if (!isObjectId(communityId)) return Errors.badRequest("Invalid community id.");
  const body = await readJson(req, pinSchema);
  if (!body.ok) return body.response;
  const result = await setPinned(communityId, userId, body.data.postId);
  if (!result.ok) return communityDenied(result);
  return jsonOk({ pinnedPostId: body.data.postId });
}
