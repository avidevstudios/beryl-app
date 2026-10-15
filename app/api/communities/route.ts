import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { communityDenied, isObjectId, readJson, readQuery, signedIn } from "@/server/lib/community-route";
import { createCommunity, getCommunityBySlug, listCommunities } from "@/server/services/community.service";
import { createCommunitySchema, listCommunitiesQuerySchema } from "@/validators/community";

/** Phase C-2: search and browse communities (?q, ?topic), or one by its link (?slug). */
export async function GET(req: NextRequest) {
  const userId = await signedIn();
  if (!userId) return Errors.unauthorized();
  const query = readQuery(req, listCommunitiesQuerySchema, ["q", "topic", "slug", "cursor", "limit"]);
  if (!query.ok) return query.response;
  if (query.data.slug) {
    const community = await getCommunityBySlug(query.data.slug, userId);
    return community ? jsonOk({ community }) : communityDenied({ reason: "not_found" });
  }
  return jsonOk(await listCommunities(userId, query.data));
}

/** Phase C-2: create a community (you become its owner). Rate-limited. */
export async function POST(req: NextRequest) {
  const userId = await signedIn();
  if (!userId) return Errors.unauthorized();
  const body = await readJson(req, createCommunitySchema);
  if (!body.ok) return body.response;
  const result = await createCommunity(userId, body.data);
  if (!result.ok) return communityDenied(result);
  return jsonOk({ community: result.community });
}
