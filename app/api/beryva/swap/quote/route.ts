import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, sendFailure } from "@/server/beryva/http";
import { quoteSwap } from "@/server/beryva/swap/swap.service";
import { swapQuoteSchema } from "@/validators/beryva";

/** Phase I-6: a live Beryva Swap quote from the pool (what comes out, minimum, price impact, fees, approval needed). */
export async function GET(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = swapQuoteSchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "That quote request isn't valid.", "bad_request");
  const result = await quoteSwap(route.actor, parsed.data);
  if (!result.ok) return sendFailure(result);
  return jsonOk({ quote: result.quote });
}
