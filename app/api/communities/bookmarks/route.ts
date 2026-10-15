import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { communityDenied, readQuery, signedIn } from "@/server/lib/community-route";
import { listBookmarks } from "@/server/services/community-post.service";
import { pageQuerySchema } from "@/validators/community";

/** Phase C-2: my bookmarked community posts. */
export async function GET(req: NextRequest) {
  const userId = await signedIn();
  if (!userId) return Errors.unauthorized();
  const query = readQuery(req, pageQuerySchema, ["cursor", "limit"]);
  if (!query.ok) return query.response;
  return jsonOk(await listBookmarks(userId, query.data));
}
