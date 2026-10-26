import { NextRequest } from "next/server";
import { jsonOk } from "@/server/lib/api-response";
import { keyRoute, nairaFailure } from "@/server/beryva/http";
import { openNairaAccount } from "@/server/beryva/naira/account.service";

/** Phase I-7: get your own naira account number (Tier 1 and up). Asking again returns the same one. */
export async function POST(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const result = await openNairaAccount(route.actor);
  if (!result.ok) return nairaFailure(result);
  return jsonOk({ account: result.account });
}
