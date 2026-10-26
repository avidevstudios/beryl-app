import { admin, searchParam } from "@/server/admin/route";
import { listApprovals } from "@/server/admin/approvals.service";

export const dynamic = "force-dynamic";

/** Phase A-1: four-eyes requests this role can act on. Any admin with the permission may look; only another admin may decide. */
export const GET = admin("dashboard.view", "read", async ({ actor, req }) => {
  const status = searchParam(req, "status");
  return { ok: true as const, items: await listApprovals(actor, { status: status === "decided" ? "decided" : status === "pending" ? "pending" : undefined }) };
});

