import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { beryvaRoute, keyRoute, p2pFailure, readJson } from "@/server/beryva/http";
import { createAd, myAds } from "@/server/beryva/p2p/ads.service";
import { createAdSchema } from "@/validators/beryva-p2p";

/** Phase I-8: the person's own P2P ads. */
export async function GET(req: NextRequest) {
  const route = await beryvaRoute(req, { lockGate: true });
  if (!route.ok) return route.response;
  return jsonOk({ ads: await myAds(route.userId) });
}

/** Phase I-8: post an ad (Tier 2). */
export async function POST(req: NextRequest) {
  const parsed = createAdSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "That ad isn't valid.", "bad_request");
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const result = await createAd(route.actor, parsed.data);
  if (!result.ok) return p2pFailure(result);
  return jsonOk({ ad: result.ad }, 201);
}
