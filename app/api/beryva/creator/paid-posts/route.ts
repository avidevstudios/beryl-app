import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { beryvaRoute, creatorFailure, keyRoute, readJson } from "@/server/beryva/http";
import { makePaid } from "@/server/beryva/creator/paid-posts.service";
import { makePaidSchema } from "@/validators/beryva-creator";

/** Phase W-2: the author turns their post into a paid post (encrypted on IPFS), then registers its price from their wallet. */
export async function POST(req: NextRequest) {
  const parsed = makePaidSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "That request isn't valid.", "bad_request");
  let actor;
  if (parsed.data.method === "beryva") {
    const route = await keyRoute(req);
    if (!route.ok) return route.response;
    actor = route.actor;
  } else {
    const route = await beryvaRoute(req);
    if (!route.ok) return route.response;
    actor = { userId: route.userId, sessionId: route.sessionId, context: await route.context() };
  }
  const result = await makePaid(actor, parsed.data);
  if (!result.ok) return creatorFailure(result);
  return jsonOk({ step: result.step }, 201);
}
