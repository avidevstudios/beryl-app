import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { beryvaRoute, creatorFailure } from "@/server/beryva/http";
import { paymentOptions } from "@/server/beryva/creator/payments.service";
import { creatorOptionsSchema } from "@/validators/beryva-creator";

export const dynamic = "force-dynamic";

/** Phase W-2: what the tip sheet offers for a post or profile (or why it can't be tipped). */
export async function GET(req: NextRequest) {
  const parsed = creatorOptionsSchema.safeParse({ type: req.nextUrl.searchParams.get("type"), id: req.nextUrl.searchParams.get("id") });
  if (!parsed.success) return jsonError(400, "That request isn't valid.", "bad_request");
  const route = await beryvaRoute(req);
  if (!route.ok) return route.response;
  const result = await paymentOptions(route.userId, parsed.data);
  if (!result.ok) return creatorFailure(result);
  return jsonOk({ options: result.options });
}
