import { admin } from "@/server/admin/route";
import { replayWebhook } from "@/server/admin/money.service";

export const POST = admin<{ eventId: string }>("money.webhooks", "write", ({ actor, params, body }) => replayWebhook(actor, params.eventId, { reason: body.reason }));
