import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { communityDenied, readQuery, signedIn } from "@/server/lib/community-route";
import { homeFeed } from "@/server/services/community-post.service";
import { homeFeedQuerySchema } from "@/validators/community";

/** Phase C-2: the Community home feed (my communities, not muted), Latest or Top. */
export async function GET(req: NextRequest) {
  const userId = await signedIn();
  if (!userId) return Errors.unauthorized();
  const query = readQuery(req, homeFeedQuerySchema, ["sort", "cursor", "limit"]);
  if (!query.ok) return query.response;
  return jsonOk(await homeFeed(userId, query.data.sort, query.data));
}
