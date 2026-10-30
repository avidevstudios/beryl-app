import { NextRequest } from "next/server";
import { Errors, jsonError, jsonOk } from "@/server/lib/api-response";
import { beryvaRoute } from "@/server/beryva/http";
import { nameLimited, resolveNameForAsset, type NameAsset } from "@/server/beryva/names/names.service";
import { fullName, nameFromRecipient } from "@/lib/beryva/names/rules";

export const dynamic = "force-dynamic";

const ASSETS: NameAsset[] = ["ETH", "USDC", "SOL", "BTC"];

/** Phase W-1: the address a name.beryl pays for an asset (the send form's preview; the send reads it again itself). */
export async function GET(req: NextRequest) {
  const route = await beryvaRoute(req);
  if (!route.ok) return route.response;
  const resetAt = await nameLimited("lookup", route.userId);
  if (resetAt) return Errors.rateLimited(resetAt);
  const name = nameFromRecipient(req.nextUrl.searchParams.get("name") ?? "");
  const asset = req.nextUrl.searchParams.get("asset") as NameAsset;
  if (!name || !ASSETS.includes(asset)) return Errors.badRequest(`Enter a name like ${fullName("avidevstudios")}.`);
  const r = await resolveNameForAsset(name, asset);
  if (!r.ok) return jsonError(r.reason === "unavailable" ? 503 : r.reason === "not_found" ? 404 : 409, r.message, r.reason);
  return jsonOk({ name: fullName(r.name), address: r.address });
}
