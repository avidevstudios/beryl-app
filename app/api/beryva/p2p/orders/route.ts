import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { beryvaRoute, keyRoute, p2pFailure, readJson } from "@/server/beryva/http";
import { myOrders, openOrder } from "@/server/beryva/p2p/orders.service";
import { indexEscrowEvents } from "@/server/beryva/p2p/indexer";
import { openOrderSchema } from "@/validators/beryva-p2p";

/** Phase I-8: the person's orders, newest first (brought up to date with both chains first). */
export async function GET(req: NextRequest) {
  const route = await beryvaRoute(req, { lockGate: true });
  if (!route.ok) return route.response;
  await indexEscrowEvents();
  return jsonOk({ orders: await myOrders(route.userId) });
}

/** Phase I-8: open an order on an ad. */
export async function POST(req: NextRequest) {
  const parsed = openOrderSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "That order isn't valid.", "bad_request");
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const result = await openOrder(route.actor, parsed.data);
  if (!result.ok) return p2pFailure(result);
  return jsonOk({ order: result.order }, result.reused ? 200 : 201);
}
