import { admin } from "@/server/admin/route";
import { decideTakedown } from "@/server/admin/moderation.service";

export const POST = admin<{ takedownId: string }>("takedowns.manage", "write", ({ actor, params, body }) =>
  decideTakedown(actor, params.takedownId, { action: body.action, reason: body.reason })
);
