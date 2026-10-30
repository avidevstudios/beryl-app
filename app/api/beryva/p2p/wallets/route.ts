import { NextRequest } from "next/server";
import { jsonOk } from "@/server/lib/api-response";
import { beryvaRoute } from "@/server/beryva/http";
import { myCreatorWallets } from "@/server/beryva/creator/payments.service";

/** Phase I-8: the wallets the person can trade from (the Beryva wallet when set up, and their own outside wallets). */
export async function GET(req: NextRequest) {
  const route = await beryvaRoute(req, { lockGate: true });
  if (!route.ok) return route.response;
  return jsonOk(await myCreatorWallets(route.userId));
}
