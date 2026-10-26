import { admin, searchParam } from "@/server/admin/route";
import { listSongs } from "@/server/admin/songs.service";

export const dynamic = "force-dynamic";

export const GET = admin("songs.manage", "read", ({ actor, req }) => listSongs(actor, { q: searchParam(req, "q"), status: searchParam(req, "status") }));

