import { NextRequest } from "next/server";
import { jsonOk } from "@/server/lib/api-response";
import { beryvaRoute } from "@/server/beryva/http";
import { myCreatorWallets } from "@/server/beryva/creator/payments.service";

export const dynamic = "force-dynamic";

/** Phase W-2: the person's own wallets that can sign creator steps (for "Make this a paid post"). */
export async function GET(req: NextRequest) {
  const route = await beryvaRoute(req);
  if (!route.ok) return route.response;
  return jsonOk(await myCreatorWallets(route.userId));
}
