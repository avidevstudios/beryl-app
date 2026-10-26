import { admin } from "@/server/admin/route";
import { moderate, moderationQueue } from "@/server/admin/moderation.service";

export const dynamic = "force-dynamic";

export const GET = admin("moderation.act", "read", ({ actor }) => moderationQueue(actor));

export const POST = admin("moderation.act", "write", ({ actor, body }) =>
  moderate(actor, { targetType: body.targetType, targetId: body.targetId, action: body.action, reason: body.reason })
);
