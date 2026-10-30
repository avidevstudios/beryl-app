import { admin } from "@/server/admin/route";
import { requestApproval } from "@/server/admin/approvals.service";

/** Phase I-8: a large P2P case is resolved four-eyes: this only asks; a second admin approves, then the arbiter key signs. */
export const POST = admin<{ disputeId: string }>("disputes.resolve", "write", ({ actor, params, body }) =>
  requestApproval(actor, { kind: "resolve_p2p", disputeId: params.disputeId, toBuyer: body.toBuyer === true, reason: body.reason })
);
