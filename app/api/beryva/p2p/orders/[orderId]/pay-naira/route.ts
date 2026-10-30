import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, p2pFailure, readJson } from "@/server/beryva/http";
import { payWithNaira } from "@/server/beryva/p2p/orders.service";
import { payNairaSchema } from "@/validators/beryva-p2p";

type Params = { params: Promise<{ orderId: string }> };

/** Phase I-8: the buyer pays from the Beryva naira balance (a naira transfer, confirmed with the lock). */
export async function POST(req: NextRequest, ctx: Params) {
  const parsed = payNairaSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, "That request isn't valid.", "bad_request");
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const { orderId } = await ctx.params;
  const result = await payWithNaira(route.actor, orderId, parsed.data.idempotencyKey);
  if (!result.ok) return p2pFailure(result);
  return jsonOk({ opId: result.opId }, 201);
}
