import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { communityDenied, isObjectId, readJson, signedIn } from "@/server/lib/community-route";
import { deleteCommunity, updateCommunity } from "@/server/services/community.service";
import { loadCommunity } from "@/server/services/community-permission.service";
import { toCommunityView } from "@/server/services/community.service";
import { updateCommunitySchema } from "@/validators/community";

type Params = { params: Promise<{ communityId: string }> };

/** Phase C-2: one community (not for people banned from it). */
export async function GET(_req: NextRequest, props: Params) {
  const userId = await signedIn();
  if (!userId) return Errors.unauthorized();
  const { communityId } = await props.params;
  if (!isObjectId(communityId)) return Errors.badRequest("Invalid community id.");
  const access = await loadCommunity(communityId, userId);
  if (!access) return communityDenied({ reason: "not_found" });
  return jsonOk({ community: toCommunityView(access.community, access.membership) });
}

/** Phase C-2: the owner edits the community (name, description, topic, rules, join type, banner, avatar). */
export async function PATCH(req: NextRequest, props: Params) {
  const userId = await signedIn();
  if (!userId) return Errors.unauthorized();
  const { communityId } = await props.params;
  if (!isObjectId(communityId)) return Errors.badRequest("Invalid community id.");
  const body = await readJson(req, updateCommunitySchema);
  if (!body.ok) return body.response;
  const result = await updateCommunity(communityId, userId, body.data);
  if (!result.ok) return communityDenied(result);
  return jsonOk({ community: result.community });
}

/** Phase C-2: the owner deletes the community and everything in it. */
export async function DELETE(_req: NextRequest, props: Params) {
  const userId = await signedIn();
  if (!userId) return Errors.unauthorized();
  const { communityId } = await props.params;
  if (!isObjectId(communityId)) return Errors.badRequest("Invalid community id.");
  const result = await deleteCommunity(communityId, userId);
  if (!result.ok) return communityDenied(result);
  return jsonOk({ deleted: true });
}
