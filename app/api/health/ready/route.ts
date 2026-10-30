import { NextRequest, NextResponse } from "next/server";
import { bearerMatches, readiness } from "@/server/services/platform/health.service";

export const dynamic = "force-dynamic";

/**
 * Phase S-1: readiness: the database answers and the required settings are
 * there (503 otherwise). With `Authorization: Bearer <CRON_SECRET>` it also
 * names the missing settings (never their values).
 */
export async function GET(req: NextRequest) {
  const result = await readiness({ showMissing: bearerMatches(req.headers.get("authorization"), process.env.CRON_SECRET) });
  return NextResponse.json(result, { status: result.ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
