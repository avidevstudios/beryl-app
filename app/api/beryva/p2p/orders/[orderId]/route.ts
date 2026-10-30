import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { beryvaRoute, p2pFailure } from "@/server/beryva/http";
import { getOrder } from "@/server/beryva/p2p/orders.service";
import { indexEscrowEvents } from "@/server/beryva/p2p/indexer";

type Params = { params: Promise<{ orderId: string }> };

export const dynamic = "force-dynamic";

/** Phase I-8: one order, to its two sides. */
export async function GET(req: NextRequest, ctx: Params) {
  const route = await beryvaRoute(req, { lockGate: true });
  if (!route.ok) return route.response;
  await indexEscrowEvents();
  const { orderId } = await ctx.params;
  const result = await getOrder(route.userId, orderId);
  if (!result.ok) return p2pFailure(result);
  return jsonOk({ order: result.order });
}
