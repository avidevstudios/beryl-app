import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, nairaFailure } from "@/server/beryva/http";
import { liveQuote } from "@/server/beryva/naira/trade.service";
import { nairaQuoteQuerySchema } from "@/validators/beryva-naira";

/** Phase I-7: a live buy or sell quote (rate, fee, what you get, when it runs out). Nothing is reserved. */
export async function GET(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = nairaQuoteQuerySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "Enter an amount.", "bad_request");
  const result = await liveQuote(route.actor, parsed.data);
  if (!result.ok) return nairaFailure(result);
  return jsonOk({ quote: result.quote });
}
