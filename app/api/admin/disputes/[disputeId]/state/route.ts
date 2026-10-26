import { admin } from "@/server/admin/route";
import { moveDispute } from "@/server/admin/disputes.service";

/** Phase A-1: the service checks disputes.resolve for the two resolutions. */
export const POST = admin<{ disputeId: string }>("disputes.manage", "write", ({ actor, params, body }) => moveDispute(actor, params.disputeId, { state: body.state, reason: body.reason }));
