import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, p2pFailure, readJson } from "@/server/beryva/http";
import { orderStep } from "@/server/beryva/p2p/orders.service";
import { orderStepSchema } from "@/validators/beryva-p2p";

type Params = { params: Promise<{ orderId: string }> };

/**
 * Phase I-8: an escrow step (fund, mark paid, dispute, release, refund,
 * cancel). From the Beryva wallet: the sends to confirm on the key page with
 * the lock. From Phantom or MetaMask: the exact transaction for it to send.
 */
export async function POST(req: NextRequest, ctx: Params) {
  const parsed = orderStepSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, "That step isn't valid.", "bad_request");
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const { orderId } = await ctx.params;
  const result = await orderStep(route.actor, orderId, parsed.data);
  if (!result.ok) return p2pFailure(result);
  return jsonOk({ step: result.step });
}
