import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { getCurrentSession } from "@/server/lib/session";
import { endAdminSession, listFactors } from "@/server/admin/auth.service";
import { adminCookie, adminRoute, clearAdminCookie } from "@/server/admin/guard";
import { ROLE_PERMISSIONS, ADMIN_IDLE_MINUTES } from "@/lib/admin/config";

export const dynamic = "force-dynamic";

/** Phase A-1: who's in the console (role, permissions, own factors). A request here counts as activity. */
export async function GET(req: NextRequest) {
  const route = await adminRoute(req, "dashboard.view", "read");
  if (!route.ok) return route.response;
  return jsonOk({
    role: route.actor.role,
    permissions: ROLE_PERMISSIONS[route.actor.role],
    idleMinutes: ADMIN_IDLE_MINUTES,
    factors: await listFactors(route.actor.userId),
  });
}

/** Leaving the console: the admin session ends (the Beryl session stays signed in). */
export async function DELETE() {
  const session = await getCurrentSession();
  if (!session) return Errors.unauthorized();
  await endAdminSession(session.userId, await adminCookie());
  await clearAdminCookie();
  return jsonOk({ left: true });
}
