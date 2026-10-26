import { admin } from "@/server/admin/route";
import { assignDispute } from "@/server/admin/disputes.service";

export const POST = admin<{ disputeId: string }>("disputes.manage", "write", ({ actor, params, body }) => assignDispute(actor, params.disputeId, { adminUserId: body.adminUserId, reason: body.reason }));
