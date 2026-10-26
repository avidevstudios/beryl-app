import { admin } from "@/server/admin/route";
import { cancelApproval, decideApproval } from "@/server/admin/approvals.service";

/** Phase A-1: approve or turn down (the service checks the kind's permission and that it isn't your own request). */
export const POST = admin<{ approvalId: string }>("dashboard.view", "write", ({ actor, params, body }) =>
  decideApproval(actor, params.approvalId, { approve: body.approve === true, reason: body.reason })
);

/** Cancel your own waiting request. */
export const DELETE = admin<{ approvalId: string }>("dashboard.view", "write", ({ actor, params }) => cancelApproval(actor, params.approvalId));
