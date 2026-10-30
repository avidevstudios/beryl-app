import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, p2pFailure, readJson } from "@/server/beryva/http";
import { updateAd } from "@/server/beryva/p2p/ads.service";
import { updateAdSchema } from "@/validators/beryva-p2p";

/** Phase I-8: edit, pause, resume or delete an ad. */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ adId: string }> }) {
  const parsed = updateAdSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "That change isn't valid.", "bad_request");
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const { adId } = await ctx.params;
  const result = await updateAd(route.actor, adId, parsed.data);
  if (!result.ok) return p2pFailure(result);
  return jsonOk({ ad: result.ad });
}
