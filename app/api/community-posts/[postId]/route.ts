import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { communityDenied, isObjectId, signedIn } from "@/server/lib/community-route";
import { deletePost, getPostThread } from "@/server/services/community-post.service";

type Params = { params: Promise<{ postId: string }> };

/** Phase C-2: a post with what's above it and its whole reply thread. */
export async function GET(_req: NextRequest, props: Params) {
  const userId = await signedIn();
  if (!userId) return Errors.unauthorized();
  const { postId } = await props.params;
  if (!isObjectId(postId)) return Errors.badRequest("Invalid post id.");
  const result = await getPostThread(postId, userId);
  if (!result.ok) return communityDenied(result);
  return jsonOk(result.thread);
}

/** Phase C-2: the author deletes their own post (posts can't be edited). */
export async function DELETE(_req: NextRequest, props: Params) {
  const userId = await signedIn();
  if (!userId) return Errors.unauthorized();
  const { postId } = await props.params;
  if (!isObjectId(postId)) return Errors.badRequest("Invalid post id.");
  const result = await deletePost(postId, userId);
  if (!result.ok) return communityDenied(result);
  return jsonOk({ deleted: true });
}
