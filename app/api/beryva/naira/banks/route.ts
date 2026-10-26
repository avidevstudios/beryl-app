import { NextRequest } from "next/server";
import { jsonOk } from "@/server/lib/api-response";
import { keyRoute, nairaFailure } from "@/server/beryva/http";
import { listBanks } from "@/server/beryva/naira/transfer.service";

/** Phase I-7: Nigerian banks a payout can go to. */
export async function GET(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const result = await listBanks(route.actor);
  if (!result.ok) return nairaFailure(result);
  return jsonOk({ banks: result.banks });
}
