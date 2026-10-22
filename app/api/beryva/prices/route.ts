import { NextRequest } from "next/server";
import { Errors, jsonError, jsonOk } from "@/server/lib/api-response";
import { beryvaRoute } from "@/server/beryva/http";
import { getPrices } from "@/server/beryva/prices/prices.service";

/** Phase I-6: USD and NGN prices of ETH, USDC, SOL and BTC (mainnet prices, for display only), with the 24h change. */
export async function GET(req: NextRequest) {
  const route = await beryvaRoute(req);
  if (!route.ok) return route.response;
  const result = await getPrices(route.userId);
  if (!result.ok) {
    if (result.reason === "unavailable") return jsonError(503, result.message, "prices_unavailable");
    return Errors.rateLimited(result.resetAt ?? new Date());
  }
  return jsonOk({ prices: result.prices });
}
