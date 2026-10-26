import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, lockFailure } from "@/server/beryva/http";
import { listHistory } from "@/server/beryva/send/history.service";
import { historyQuerySchema } from "@/validators/beryva";

/** Phase I-5: all four assets, in and out, newest first. Filters: asset, direction. Unlocked only. Phase I-7: naira too (asset NGN for naira only). */
export async function GET(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = historyQuerySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) return jsonError(400, "That filter isn't valid.", "bad_request");
  const result = await listHistory(route.actor, parsed.data);
  if (!result.ok) return lockFailure(result);
  return jsonOk({ items: result.items, nextCursor: result.nextCursor, unavailable: result.unavailable, indexed: result.indexed });
}
