import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { beryvaRoute, p2pFailure } from "@/server/beryva/http";
import { market } from "@/server/beryva/p2p/ads.service";
import { marketSchema } from "@/validators/beryva-p2p";

/** Phase I-8: the market, filtered and sorted (best price first). */
export async function GET(req: NextRequest) {
  const parsed = marketSchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) return jsonError(400, "Those filters aren't valid.", "bad_request");
  const route = await beryvaRoute(req, { lockGate: true });
  if (!route.ok) return route.response;
  const result = await market(route.userId, parsed.data);
  if (!result.ok) return p2pFailure(result);
  return jsonOk({ ads: result.ads });
}
