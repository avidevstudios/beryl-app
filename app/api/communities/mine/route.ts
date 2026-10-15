import { type NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { communityDenied, signedIn } from "@/server/lib/community-route";
import { myCommunities } from "@/server/services/community.service";

/** Phase C-2: the communities I'm a member of. */
export async function GET(_req: NextRequest) {
  const userId = await signedIn();
  if (!userId) return Errors.unauthorized();
  return jsonOk({ items: await myCommunities(userId) });
}
