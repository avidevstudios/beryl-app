import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { communityDenied, isObjectId, signedIn } from "@/server/lib/community-route";
import { removePost } from "@/server/services/community-post.service";

type Params = { params: Promise<{ postId: string }> };

/** Phase C-2: a moderator removes a post. */
export async function POST(_req: NextRequest, props: Params) {
  const userId = await signedIn();
  if (!userId) return Errors.unauthorized();
  const { postId } = await props.params;
  if (!isObjectId(postId)) return Errors.badRequest("Invalid post id.");
  const result = await removePost(postId, userId);
  if (!result.ok) return communityDenied(result);
  return jsonOk({ removed: true });
}
