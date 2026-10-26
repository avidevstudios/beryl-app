import { admin, str } from "@/server/admin/route";
import { decideKyc } from "@/server/admin/kyc.service";

export const POST = admin<{ userId: string }>("kyc.review", "write", ({ actor, params, body }) =>
  decideKyc(actor, params.userId, { approve: body.approve === true, rejectReason: str(body.rejectReason) || undefined, reason: body.reason })
);
