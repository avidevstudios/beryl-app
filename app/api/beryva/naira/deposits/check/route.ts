import { NextRequest } from "next/server";
import { jsonOk } from "@/server/lib/api-response";
import { keyRoute, nairaFailure } from "@/server/beryva/http";
import { pullDeposits } from "@/server/beryva/naira/account.service";

/** Phase I-7: "Check for deposits": reads your recent deposits from the provider and credits any not credited yet. */
export async function POST(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const result = await pullDeposits(route.actor);
  if (!result.ok) return nairaFailure(result);
  return jsonOk({ credited: result.credited });
}
