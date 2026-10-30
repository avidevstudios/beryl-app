import { NextRequest } from "next/server";
import { jsonOk } from "@/server/lib/api-response";
import { keyRoute, p2pFailure } from "@/server/beryva/http";
import { cancelUnfunded } from "@/server/beryva/p2p/orders.service";

type Params = { params: Promise<{ orderId: string }> };

/** Phase I-8: cancel an order before its crypto is locked (nothing on chain moves). */
export async function POST(req: NextRequest, ctx: Params) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const { orderId } = await ctx.params;
  const result = await cancelUnfunded(route.actor, orderId);
  if (!result.ok) return p2pFailure(result);
  return jsonOk({ order: result.order });
}
