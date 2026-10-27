import { NextRequest } from "next/server";
import { Errors, jsonError, jsonOk } from "@/server/lib/api-response";
import { beryvaRoute } from "@/server/beryva/http";
import { myNames, nameLimited, NamesUnavailableError } from "@/server/beryva/names/names.service";

export const dynamic = "force-dynamic";

/** Phase W-1: the names held by this person's Solana wallets (Beryva and sign-in wallets), read from devnet. Behind the Beryva lock, like the rest of the Wallet area. */
export async function GET(req: NextRequest) {
  const route = await beryvaRoute(req, { lockGate: true });
  if (!route.ok) return route.response;
  const resetAt = await nameLimited("mine", route.userId);
  if (resetAt) return Errors.rateLimited(resetAt);
  try {
    return jsonOk(await myNames(route.userId));
  } catch (err) {
    if (err instanceof NamesUnavailableError) return jsonError(503, err.message, "unavailable");
    throw err;
  }
}
