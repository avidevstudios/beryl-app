import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { beryvaRoute } from "@/server/beryva/http";
import { getPayment } from "@/server/beryva/creator/payments.service";

export const dynamic = "force-dynamic";

/** Phase W-2: a tip or purchase (the payer's or the creator's), checked on its chain while it's moving. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ paymentId: string }> }) {
  const route = await beryvaRoute(req);
  if (!route.ok) return route.response;
  const { paymentId } = await ctx.params;
  const payment = await getPayment(route.userId, paymentId);
  if (!payment) return jsonError(404, "That payment isn't available.", "not_found");
  return jsonOk({ payment });
}
