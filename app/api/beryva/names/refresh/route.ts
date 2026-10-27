import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { beryvaRoute, readJson } from "@/server/beryva/http";
import { forgetBadge, forgetName } from "@/server/beryva/names/names.service";
import { canonicalName } from "@/lib/beryva/names/rules";
import { nameRefreshSchema } from "@/validators/beryva";

/** Phase W-1: after a name changed in the person's wallet, read it (and their badge) from the chain again. */
export async function POST(req: NextRequest) {
  const route = await beryvaRoute(req);
  if (!route.ok) return route.response;
  const parsed = nameRefreshSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, "That request isn't valid.", "bad_request");
  await Promise.all([forgetName(canonicalName(parsed.data.name)), forgetBadge(route.userId)]);
  return jsonOk({ refreshed: true });
}
