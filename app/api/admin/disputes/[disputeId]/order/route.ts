import { admin } from "@/server/admin/route";
import { caseOrder } from "@/server/admin/disputes.service";

export const dynamic = "force-dynamic";

/** Phase I-8: the P2P order behind a case (chat and escrow included). Audited. */
export const GET = admin<{ disputeId: string }>("disputes.view", "read", ({ actor, params }) => caseOrder(actor, params.disputeId));
