import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { communityDenied, isObjectId, signedIn } from "@/server/lib/community-route";
import { setBookmark } from "@/server/services/community-post.service";

type Params = { params: Promise<{ postId: string }> };

async function handle(props: Params, on: boolean) {
  const userId = await signedIn();
  if (!userId) return Errors.unauthorized();
  const { postId } = await props.params;
  if (!isObjectId(postId)) return Errors.badRequest("Invalid post id.");
  const result = await setBookmark(postId, userId, on);
  if (!result.ok) return communityDenied(result);
  return jsonOk({ on: result.on });
}

/** Phase C-2: bookmark a post (private to you). Rate-limited. */
export async function POST(_req: NextRequest, props: Params) {
  return handle(props, true);
}

/** Phase C-2: remove the bookmark. */
export async function DELETE(_req: NextRequest, props: Params) {
  return handle(props, false);
}
