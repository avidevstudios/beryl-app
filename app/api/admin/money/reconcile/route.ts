import { admin } from "@/server/admin/route";
import { listReconciliations, runReconciliation } from "@/server/admin/money.service";

export const dynamic = "force-dynamic";

export const GET = admin("money.reconcile", "read", ({ actor }) => listReconciliations(actor));

export const POST = admin("money.reconcile", "write", ({ actor, body }) => runReconciliation(actor, { reason: body.reason }));
