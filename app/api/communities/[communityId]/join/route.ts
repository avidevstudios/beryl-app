import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { communityDenied, isObjectId, readJson, signedIn } from "@/server/lib/community-route";
import { joinCommunity } from "@/server/services/community.service";
import { joinCommunitySchema } from "@/validators/community";

type Params = { params: Promise<{ communityId: string }> };

/** Phase C-2: join (rules accepted first). Open: you're in. Request to join: a pending request. Rate-limited. */
export async function POST(req: NextRequest, props: Params) {
  const userId = await signedIn();
  if (!userId) return Errors.unauthorized();
  const { communityId } = await props.params;
  if (!isObjectId(communityId)) return Errors.badRequest("Invalid community id.");
  const body = await readJson(req, joinCommunitySchema);
  if (!body.ok) return body.response;
  const result = await joinCommunity(communityId, userId, body.data.acceptRules);
  if (!result.ok) return communityDenied(result);
  return jsonOk({ status: result.status });
}
