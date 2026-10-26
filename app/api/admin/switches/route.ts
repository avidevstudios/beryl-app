import { admin } from "@/server/admin/route";
import { listSwitches } from "@/server/admin/switches.service";

export const dynamic = "force-dynamic";

export const GET = admin("switches.pause", "read", ({ actor }) => listSwitches(actor));
