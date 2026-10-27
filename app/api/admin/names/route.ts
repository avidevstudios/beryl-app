import { admin, searchParam } from "@/server/admin/route";
import { listNames } from "@/server/admin/names.service";

export const dynamic = "force-dynamic";

/** Phase W-1: Beryl names on Solana devnet, the reserved list and the program's authority (read only). */
export const GET = admin("users.view", "read", ({ actor, req }) => listNames(actor, { q: searchParam(req, "q") }));
