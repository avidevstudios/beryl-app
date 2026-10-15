import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { communityDenied, isObjectId, readJson, signedIn } from "@/server/lib/community-route";
import { setCommunityMuted } from "@/server/services/community.service";
import { muteCommunitySchema } from "@/validators/community";

type Params = { params: Promise<{ communityId: string }> };

/** Phase C-2: mute or unmute a community (it leaves or rejoins your home feed). */
export async function PUT(req: NextRequest, props: Params) {
  const userId = await signedIn();
  if (!userId) return Errors.unauthorized();
  const { communityId } = await props.params;
  if (!isObjectId(communityId)) return Errors.badRequest("Invalid community id.");
  const body = await readJson(req, muteCommunitySchema);
  if (!body.ok) return body.response;
  const result = await setCommunityMuted(communityId, userId, body.data.muted);
  if (!result.ok) return communityDenied(result);
  return jsonOk({ muted: body.data.muted });
}
