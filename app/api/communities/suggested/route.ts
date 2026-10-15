import { type NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { communityDenied, signedIn } from "@/server/lib/community-route";
import { suggestedCommunities } from "@/server/services/community.service";

/** Phase C-2: communities to join, in the topics of mine first. */
export async function GET(_req: NextRequest) {
  const userId = await signedIn();
  if (!userId) return Errors.unauthorized();
  return jsonOk({ items: await suggestedCommunities(userId) });
}
