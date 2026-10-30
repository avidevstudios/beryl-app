import { NextRequest } from "next/server";
import { jsonOk } from "@/server/lib/api-response";
import { beryvaRoute, creatorFailure } from "@/server/beryva/http";
import { creatorDashboard } from "@/server/beryva/creator/dashboard.service";

export const dynamic = "force-dynamic";

/** Phase W-2: the creator dashboard (earnings, supporters, recent tips and sales), read from the chains' events. Behind the Beryva lock, like the rest of the Wallet area. */
export async function GET(req: NextRequest) {
  const route = await beryvaRoute(req, { lockGate: true });
  if (!route.ok) return route.response;
  const result = await creatorDashboard(route.userId);
  if (!result.ok) return creatorFailure(result);
  return jsonOk({ dashboard: result.dashboard });
}
