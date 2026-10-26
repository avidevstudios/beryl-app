import { admin } from "@/server/admin/route";
import { requestAdjustment } from "@/server/admin/money.service";

/** Phase A-1: a manual ledger adjustment, four-eyes. The amount comes in naira (two decimals). */
export const POST = admin("money.ledger_adjust", "write", ({ actor, body }) =>
  requestAdjustment(actor, { userId: body.userId, direction: body.direction, amountKobo: Math.round(Number(body.amount) * 100), reason: body.reason })
);
