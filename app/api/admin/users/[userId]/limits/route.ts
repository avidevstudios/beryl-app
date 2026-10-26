import { admin } from "@/server/admin/route";
import { requestApproval } from "@/server/admin/approvals.service";

const kobo = (v: unknown) => (v === null || v === undefined || v === "" ? null : Math.round(Number(v) * 100));

/** Phase A-1: raising a person's naira limits is four-eyes. Amounts come in naira. */
export const POST = admin<{ userId: string }>("users.raise_limits", "write", ({ actor, params, body }) =>
  requestApproval(actor, {
    kind: "raise_limits",
    userId: params.userId,
    perTransfer: kobo(body.perTransfer),
    dailyOut: kobo(body.dailyOut),
    tradePerOrder: kobo(body.tradePerOrder),
    tradeDaily: kobo(body.tradeDaily),
    untilDays: Number(body.untilDays),
    reason: body.reason,
  })
);
