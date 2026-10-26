import { admin } from "@/server/admin/route";
import { getDispute } from "@/server/admin/disputes.service";

export const dynamic = "force-dynamic";

export const GET = admin<{ disputeId: string }>("disputes.view", "read", ({ actor, params }) => getDispute(actor, params.disputeId));
