import { NextRequest } from "next/server";
import { adminFailure, adminRoute } from "@/server/admin/guard";
import { exportAudit } from "@/server/admin/audit-log.service";
import { searchParam } from "@/server/admin/route";

export const dynamic = "force-dynamic";

/** Phase A-1: the audit log as CSV (up to 10,000 rows, the same filters as the list). */
export async function GET(req: NextRequest) {
  const route = await adminRoute(req, "audit.view", "export");
  if (!route.ok) return route.response;
  const result = await exportAudit(route.actor, {
    adminId: searchParam(req, "adminId"),
    action: searchParam(req, "action"),
    targetId: searchParam(req, "targetId"),
    outcome: searchParam(req, "outcome"),
    from: searchParam(req, "from"),
    to: searchParam(req, "to"),
  });
  if (!result.ok) return adminFailure(result);
  const stamp = new Date().toISOString().slice(0, 10);
  return new Response(result.csv, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="beryl-admin-audit-${stamp}.csv"`, "Cache-Control": "private, no-store" },
  });
}
