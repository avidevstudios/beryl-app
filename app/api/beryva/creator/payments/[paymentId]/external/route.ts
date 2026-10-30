import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { beryvaRoute, creatorFailure, readJson } from "@/server/beryva/http";
import { externalSubmitted } from "@/server/beryva/creator/payments.service";
import { creatorHashSchema } from "@/validators/beryva-creator";

/** Phase W-2: Phantom or MetaMask sent the payment; Beryl checks its transaction on chain. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ paymentId: string }> }) {
  const parsed = creatorHashSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, "That isn't a transaction hash.", "bad_request");
  const route = await beryvaRoute(req);
  if (!route.ok) return route.response;
  const { paymentId } = await ctx.params;
  const result = await externalSubmitted({ userId: route.userId, context: await route.context() }, paymentId, parsed.data.hash);
  if (!result.ok) return creatorFailure(result);
  return jsonOk({ payment: result.payment });
}
