import { admin } from "@/server/admin/route";
import { freezeMoney } from "@/server/admin/users.service";

export const POST = admin<{ userId: string }>("users.freeze_money", "write", ({ actor, params, body }) => freezeMoney(actor, params.userId, { reason: body.reason }));
