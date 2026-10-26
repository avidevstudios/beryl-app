import { admin } from "@/server/admin/route";
import { recheck } from "@/server/admin/money.service";

export const POST = admin("money.recheck", "write", ({ actor, body }) => recheck(actor, { type: body.type, id: body.id, reason: body.reason }));
