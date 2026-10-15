import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { communityDenied, isObjectId, signedIn } from "@/server/lib/community-route";
import { dismissReports } from "@/server/services/community-post.service";

type Params = { params: Promise<{ communityId: string; postId: string }> };

/** Phase C-2: a moderator keeps a reported post and dismisses its reports. */
export async function POST(_req: NextRequest, props: Params) {
  const userId = await signedIn();
  if (!userId) return Errors.unauthorized();
  const { communityId, postId } = await props.params;
  if (!isObjectId(communityId) || !isObjectId(postId)) return Errors.badRequest("Invalid id.");
  const result = await dismissReports(communityId, userId, postId);
  if (!result.ok) return communityDenied(result);
  return jsonOk({ dismissed: true });
}
