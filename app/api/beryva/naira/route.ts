import { NextRequest } from "next/server";
import { jsonOk } from "@/server/lib/api-response";
import { keyRoute, nairaFailure } from "@/server/beryva/http";
import { nairaSummary } from "@/server/beryva/naira/account.service";

/** Phase I-7: the naira home: balance, account number, tier and limits, what each area runs on, the latest activity. */
export async function GET(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const result = await nairaSummary(route.actor);
  if (!result.ok) return nairaFailure(result);
  return jsonOk({ summary: result.summary });
}
