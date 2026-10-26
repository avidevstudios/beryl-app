import { admin, searchParam } from "@/server/admin/route";
import { listSends, type SendFilter } from "@/server/admin/money.service";

export const dynamic = "force-dynamic";

export const GET = admin("money.view", "read", ({ actor, req }) => {
  const kind = searchParam(req, "kind");
  return listSends(actor, {
    kind: kind === "transfer" || kind === "swap" || kind === "trade" ? (kind as SendFilter["kind"]) : undefined,
    status: searchParam(req, "status"),
    stuck: searchParam(req, "stuck") === "1",
    userId: searchParam(req, "userId"),
    cursor: searchParam(req, "cursor"),
  });
});

