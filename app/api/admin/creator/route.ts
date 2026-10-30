import { admin, searchParam } from "@/server/admin/route";
import { adminCreatorView } from "@/server/admin/creator.service";

export const dynamic = "force-dynamic";

/** Phase W-2: tips, paid-post purchases and paid posts (read only). */
export const GET = admin("money.view", "read", ({ actor, req }) => adminCreatorView(actor, { status: searchParam(req, "status") }));
