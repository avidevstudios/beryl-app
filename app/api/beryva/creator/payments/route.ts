import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { beryvaRoute, creatorFailure, keyRoute, readJson } from "@/server/beryva/http";
import { reviewPayment } from "@/server/beryva/creator/payments.service";
import { creatorPaymentSchema } from "@/validators/beryva-creator";

/**
 * Phase W-2: review a tip or a paid-post purchase. From the Beryva wallet:
 * the steps to confirm on the key page with the Beryva lock. From Phantom
 * or MetaMask: the exact transaction (or calls) for that wallet to send.
 */
export async function POST(req: NextRequest) {
  const parsed = creatorPaymentSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "That request isn't valid.", "bad_request");
  if (parsed.data.method === "beryva") {
    const route = await keyRoute(req);
    if (!route.ok) return route.response;
    const result = await reviewPayment(route.actor, parsed.data);
    if (!result.ok) return creatorFailure(result);
    return jsonOk({ payment: result.payment }, result.reused ? 200 : 201);
  }
  const route = await beryvaRoute(req);
  if (!route.ok) return route.response;
  const result = await reviewPayment({ userId: route.userId, sessionId: route.sessionId, context: await route.context() }, parsed.data);
  if (!result.ok) return creatorFailure(result);
  return jsonOk({ payment: result.payment }, result.reused ? 200 : 201);
}
