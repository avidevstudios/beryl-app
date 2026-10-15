import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { communityDenied, isObjectId, signedIn } from "@/server/lib/community-route";
import { listJoinRequests } from "@/server/services/community.service";

type Params = { params: Promise<{ communityId: string }> };

/** Phase C-2: pending join requests, oldest first (moderators). */
export async function GET(_req: NextRequest, props: Params) {
  const userId = await signedIn();
  if (!userId) return Errors.unauthorized();
  const { communityId } = await props.params;
  if (!isObjectId(communityId)) return Errors.badRequest("Invalid community id.");
  const result = await listJoinRequests(communityId, userId);
  if (!result.ok) return communityDenied(result);
  return jsonOk({ items: result.items });
}
