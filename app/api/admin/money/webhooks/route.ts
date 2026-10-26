import { admin, searchParam } from "@/server/admin/route";
import { listWebhooks } from "@/server/admin/money.service";

export const dynamic = "force-dynamic";

export const GET = admin("money.webhooks", "read", ({ actor, req }) => listWebhooks(actor, { show: searchParam(req, "show") }));

