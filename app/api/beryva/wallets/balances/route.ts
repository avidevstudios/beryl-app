import { NextRequest } from "next/server";
import { jsonOk } from "@/server/lib/api-response";
import { beryvaRoute, walletFailure } from "@/server/beryva/http";
import { walletBalances } from "@/server/beryva/wallet.service";

/** Phase I-3: Sepolia ETH and test USDC for each linked wallet, read on the server (cached briefly, rate-limited). */
export async function GET(req: NextRequest) {
  const route = await beryvaRoute(req, { lockGate: true });
  if (!route.ok) return route.response;
  const result = await walletBalances(route.userId);
  if (!result.ok) return walletFailure(result);
  return jsonOk({ items: result.items, checkedAt: result.checkedAt });
}
