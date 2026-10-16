import { NextRequest } from "next/server";
import { jsonOk } from "@/server/lib/api-response";
import { keyRoute, lockFailure } from "@/server/beryva/http";
import { walletAssets } from "@/server/beryva/lock/assets.service";

/** Phase I-4: ETH, USDC, SOL and BTC with receive addresses and balances (unlocked only). `?balances=0` skips the reads. */
export async function GET(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const result = await walletAssets(route.actor, { balances: req.nextUrl.searchParams.get("balances") !== "0" });
  if (!result.ok) return lockFailure(result);
  return jsonOk({ assets: result.assets, checkedAt: result.checkedAt });
}
