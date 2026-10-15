import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { communityDenied, isObjectId, readQuery, signedIn } from "@/server/lib/community-route";
import { listMembers } from "@/server/services/community.service";
import { pageQuerySchema } from "@/validators/community";

type Params = { params: Promise<{ communityId: string }> };

/** Phase C-2: members (owner and moderators first). ?moderators=1 for the moderators only. */
export async function GET(req: NextRequest, props: Params) {
  const userId = await signedIn();
  if (!userId) return Errors.unauthorized();
  const { communityId } = await props.params;
  if (!isObjectId(communityId)) return Errors.badRequest("Invalid community id.");
  const query = readQuery(req, pageQuerySchema, ["cursor", "limit"]);
  if (!query.ok) return query.response;
  const result = await listMembers(communityId, userId, { ...query.data, moderatorsOnly: req.nextUrl.searchParams.get("moderators") === "1" });
  if (!result.ok) return communityDenied(result);
  return jsonOk(result.page);
}
