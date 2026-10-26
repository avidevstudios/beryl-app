import { timingSafeEqual } from "node:crypto";
import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { isBeryvaEnabled } from "@/server/beryva/config";
import { nairaLimited } from "@/server/beryva/naira/common";
import { reconcile } from "@/server/beryva/naira/reconcile.service";

export const dynamic = "force-dynamic";

/**
 * Phase I-7: the daily naira reconciliation, for a scheduler (Vercel Cron
 * or similar, set at launch). Admins run it from the console (Phase A-1,
 * /admin/money); this route needs `Authorization: Bearer <NAIRA_ADMIN_SECRET>`
 * (server-only, at least 32 characters). Without the setting the route
 * doesn't exist. `npm run naira:reconcile` runs the same thing locally.
 */
function authorized(req: NextRequest): boolean {
  const secret = process.env.NAIRA_ADMIN_SECRET?.trim();
  if (!secret || secret.length < 32) return false;
  const given = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  if (!isBeryvaEnabled() || !process.env.NAIRA_ADMIN_SECRET) return jsonError(404, "Not found.", "not_found");
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const denied = await nairaLimited("reconcile", ip);
  if (denied) return jsonError(429, "Too many requests.", "rate_limited");
  if (!authorized(req)) return jsonError(401, "Not allowed.", "unauthorized");
  const run = await reconcile("route");
  return jsonOk({ ok: run.ok, problems: run.problems, ledger: run.ledger, provider: run.provider, startedAt: run.startedAt, finishedAt: run.finishedAt });
}
