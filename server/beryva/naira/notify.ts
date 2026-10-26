import type { Types } from "mongoose";
import type { INairaOperation } from "@/models/beryva/naira/NairaOperation";
import { createPaymentNotification, type NairaNotificationEvent } from "@/server/services/notification.service";
import { formatNaira } from "@/lib/beryva/naira/money";
import { fmtAsset } from "@/server/beryva/send/views";

/**
 * Phase I-7: naira notifications (type beryva_payment, linked to the
 * operation's receipt). Once per operation and event, however often its
 * status is checked (createPaymentNotification's dedupe key).
 */
export async function notifyNaira(op: INairaOperation, event: NairaNotificationEvent, to: Types.ObjectId = op.userId, extra = ""): Promise<void> {
  const crypto = op.trade ? `${fmtAsset(op.trade.asset, op.trade.cryptoAmount, 8)} ${op.trade.asset}` : extra;
  await createPaymentNotification({
    userId: to,
    actorId: event === "naira_received_from" ? op.userId : null,
    event,
    detail: `${event}|${formatNaira(op.amount)}|${crypto}`,
    transferId: op._id,
    entityType: "naira_op",
  });
}
