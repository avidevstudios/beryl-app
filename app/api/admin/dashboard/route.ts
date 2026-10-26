import { admin, searchParam } from "@/server/admin/route";
import { dashboard } from "@/server/admin/dashboard.service";

export const dynamic = "force-dynamic";

export const GET = admin("dashboard.view", "read", ({ actor }) => dashboard(actor));
