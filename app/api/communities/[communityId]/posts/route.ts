import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { communityDenied, isObjectId, readJson, readQuery, signedIn } from "@/server/lib/community-route";
import { communityFeed, createPost } from "@/server/services/community-post.service";
import { communityFeedQuerySchema, createPostSchema } from "@/validators/community";

type Params = { params: Promise<{ communityId: string }> };

/** Phase C-2: a community's posts: Latest, Top or Media. */
export async function GET(req: NextRequest, props: Params) {
  const userId = await signedIn();
  if (!userId) return Errors.unauthorized();
  const { communityId } = await props.params;
  if (!isObjectId(communityId)) return Errors.badRequest("Invalid community id.");
  const query = readQuery(req, communityFeedQuerySchema, ["sort", "cursor", "limit"]);
  if (!query.ok) return query.response;
  const result = await communityFeed(communityId, userId, query.data.sort, query.data);
  if (!result.ok) return communityDenied(result);
  return jsonOk(result.page);
}

/** Phase C-2: post or reply (members only). Up to 1000 characters, 4 photos or 1 video. Rate-limited. */
export async function POST(req: NextRequest, props: Params) {
  const userId = await signedIn();
  if (!userId) return Errors.unauthorized();
  const { communityId } = await props.params;
  if (!isObjectId(communityId)) return Errors.badRequest("Invalid community id.");
  const body = await readJson(req, createPostSchema);
  if (!body.ok) return body.response;
  const result = await createPost(communityId, userId, body.data);
  if (!result.ok) return communityDenied(result);
  return jsonOk({ post: result.post });
}
