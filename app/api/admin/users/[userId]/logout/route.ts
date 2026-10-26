import { admin, str } from "@/server/admin/route";
import { forceLogout } from "@/server/admin/users.service";

export const POST = admin<{ userId: string }>("users.force_logout", "write", ({ actor, params, body }) =>
  forceLogout(actor, params.userId, { sessionId: str(body.sessionId) || null, reason: body.reason })
);
