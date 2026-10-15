import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { communityDenied, isObjectId, signedIn } from "@/server/lib/community-route";
import { listReports } from "@/server/services/community-post.service";

type Params = { params: Promise<{ communityId: string }> };

/** Phase C-2: reported posts in the community (moderators). Reporters aren't shown. */
export async function GET(_req: NextRequest, props: Params) {
  const userId = await signedIn();
  if (!userId) return Errors.unauthorized();
  const { communityId } = await props.params;
  if (!isObjectId(communityId)) return Errors.badRequest("Invalid community id.");
  const result = await listReports(communityId, userId);
  if (!result.ok) return communityDenied(result);
  return jsonOk({ items: result.items });
}
