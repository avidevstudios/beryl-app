import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { beryvaRoute, p2pFailure, readJson } from "@/server/beryva/http";
import { orderTxSubmitted } from "@/server/beryva/p2p/orders.service";
import { orderHashSchema } from "@/validators/beryva-p2p";

type Params = { params: Promise<{ orderId: string }> };

/** Phase I-8: Phantom or MetaMask sent a step; Beryl reads the escrow's event in that transaction. */
export async function POST(req: NextRequest, ctx: Params) {
  const parsed = orderHashSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, "That isn't a transaction hash.", "bad_request");
  const route = await beryvaRoute(req);
  if (!route.ok) return route.response;
  const { orderId } = await ctx.params;
  const result = await orderTxSubmitted({ userId: route.userId, context: await route.context() }, orderId, parsed.data.hash);
  if (!result.ok) return p2pFailure(result);
  return jsonOk({ order: result.order, found: result.found });
}
