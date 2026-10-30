import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { bearerMatches } from "@/server/services/platform/health.service";
import { runDailyJobs } from "@/server/services/platform/cron.service";
import { APP_BRAND } from "@/lib/brand";

export const dynamic = "force-dynamic";
// The free plan's longest function run.
export const maxDuration = 60;

/**
 * Phase S-1: the daily jobs (vercel.json, Vercel Cron). Vercel sends
 * `Authorization: Bearer <CRON_SECRET>`; anything else is refused, and
 * without a CRON_SECRET of at least 32 characters the route does nothing.
 */
export async function GET(req: NextRequest) {
  if (!bearerMatches(req.headers.get("authorization"), process.env.CRON_SECRET)) return jsonError(401, "Not allowed.", "unauthorized");
  const results = await runDailyJobs();
  return jsonOk({ app: APP_BRAND, ok: results.every((r) => r.ok), results }, results.every((r) => r.ok) ? 200 : 500);
}
