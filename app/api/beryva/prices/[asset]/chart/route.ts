import { NextRequest } from "next/server";
import { Errors, jsonError, jsonOk } from "@/server/lib/api-response";
import { beryvaRoute } from "@/server/beryva/http";
import { getChart } from "@/server/beryva/prices/prices.service";
import { chartParamsSchema, chartQuerySchema } from "@/validators/beryva";

/** Phase I-6: one coin's USD price over 24H, 7D, 1M or 1Y (the client converts to NGN). */
export async function GET(req: NextRequest, { params }: { params: Promise<{ asset: string }> }) {
  const route = await beryvaRoute(req);
  if (!route.ok) return route.response;
  const p = chartParamsSchema.safeParse(await params);
  const q = chartQuerySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!p.success || !q.success) return jsonError(400, "That chart isn't available.", "bad_request");
  const result = await getChart(route.userId, p.data.asset, q.data.range);
  if (!result.ok) {
    if (result.reason === "unavailable") return jsonError(503, result.message, "prices_unavailable");
    return Errors.rateLimited(result.resetAt ?? new Date());
  }
  return jsonOk({ chart: result.chart });
}
