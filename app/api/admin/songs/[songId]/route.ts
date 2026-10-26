import { admin } from "@/server/admin/route";
import { setSongStatus } from "@/server/admin/songs.service";

export const POST = admin<{ songId: string }>("songs.manage", "write", ({ actor, params, body }) => setSongStatus(actor, params.songId, { status: body.status, reason: body.reason }));
