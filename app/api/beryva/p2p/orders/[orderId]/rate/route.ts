import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { beryvaRoute, p2pFailure, readJson } from "@/server/beryva/http";
import { rateOrder } from "@/server/beryva/p2p/orders.service";
import { rateSchema } from "@/validators/beryva-p2p";

type Params = { params: Promise<{ orderId: string }> };

/** Phase I-8: rate the other side once the order is over, once. */
export async function POST(req: NextRequest, ctx: Params) {
  const parsed = rateSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, "Pick a rating.", "bad_request");
  const route = await beryvaRoute(req, { lockGate: true });
  if (!route.ok) return route.response;
  const { orderId } = await ctx.params;
  const result = await rateOrder(route.userId, orderId, parsed.data.good);
  if (!result.ok) return p2pFailure(result);
  return jsonOk({ rated: true });
}
