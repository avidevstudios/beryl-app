import { NextRequest } from "next/server";
import { Errors, jsonError, jsonOk } from "@/server/lib/api-response";
import { beryvaRoute } from "@/server/beryva/http";
import { lookupName, nameLimited, NamesUnavailableError } from "@/server/beryva/names/names.service";

export const dynamic = "force-dynamic";

/** Phase W-1: is this name free, reserved or taken (and by whom)? Read from Solana devnet, cached a minute. */
export async function GET(req: NextRequest) {
  const route = await beryvaRoute(req);
  if (!route.ok) return route.response;
  const resetAt = await nameLimited("lookup", route.userId);
  if (resetAt) return Errors.rateLimited(resetAt);
  const name = req.nextUrl.searchParams.get("name") ?? "";
  if (name.length > 40) return Errors.badRequest("That name is too long.");
  try {
    return jsonOk({ lookup: await lookupName(name) });
  } catch (err) {
    if (err instanceof NamesUnavailableError) return jsonError(503, err.message, "unavailable");
    throw err;
  }
}
