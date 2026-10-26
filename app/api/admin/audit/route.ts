import { admin, searchParam } from "@/server/admin/route";
import { listAudit } from "@/server/admin/audit-log.service";

export const dynamic = "force-dynamic";

export const GET = admin("audit.view", "read", ({ actor, req }) =>
  listAudit(actor, {
    adminId: searchParam(req, "adminId"),
    action: searchParam(req, "action"),
    targetId: searchParam(req, "targetId"),
    outcome: searchParam(req, "outcome"),
    from: searchParam(req, "from"),
    to: searchParam(req, "to"),
    cursor: searchParam(req, "cursor"),
  })
);

