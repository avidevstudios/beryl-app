import { admin } from "@/server/admin/route";
import { noteDispute } from "@/server/admin/disputes.service";

export const POST = admin<{ disputeId: string }>("disputes.manage", "write", ({ actor, params, body }) => noteDispute(actor, params.disputeId, { text: body.text }));
