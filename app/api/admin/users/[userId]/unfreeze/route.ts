import { admin } from "@/server/admin/route";
import { requestApproval } from "@/server/admin/approvals.service";

/** Phase A-1: unfreezing is four-eyes: this only asks; a second admin approves. */
export const POST = admin<{ userId: string }>("users.unfreeze_money", "write", ({ actor, params, body }) =>
  requestApproval(actor, { kind: "unfreeze_money", userId: params.userId, reason: body.reason })
);
