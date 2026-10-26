import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, nairaFailure, readJson } from "@/server/beryva/http";
import { draftTrade } from "@/server/beryva/naira/trade.service";
import { nairaTradeSchema } from "@/validators/beryva-naira";

/**
 * Phase I-7: review a buy or sell at a firm quote. A buy is confirmed on
 * the naira key page; a sell comes with its crypto send (`sendId`),
 * confirmed on the send key page.
 */
export async function POST(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = nairaTradeSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "That order isn't valid.", "bad_request");
  const result = await draftTrade(route.actor, parsed.data);
  if (!result.ok) return nairaFailure(result);
  return jsonOk({ op: result.op, quote: result.quote, sendId: result.sendId, reused: Boolean(result.reused) }, result.reused ? 200 : 201);
}
