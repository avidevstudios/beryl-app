import { admin } from "@/server/admin/route";
import { listAdmins } from "@/server/admin/team.service";

export const dynamic = "force-dynamic";

export const GET = admin("disputes.manage", "read", ({ actor }) => listAdmins(actor));
