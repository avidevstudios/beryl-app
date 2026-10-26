import { admin, searchParam } from "@/server/admin/route";
import { listNairaOps } from "@/server/admin/money.service";

export const dynamic = "force-dynamic";

export const GET = admin("money.view", "read", ({ actor, req }) =>
  listNairaOps(actor, { kind: searchParam(req, "kind"), status: searchParam(req, "status"), stuck: searchParam(req, "stuck") === "1", userId: searchParam(req, "userId"), cursor: searchParam(req, "cursor") })
);

