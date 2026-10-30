import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { BeryvaTransfer, type IBeryvaTransfer } from "@/models/beryva/BeryvaTransfer";
import type { IBeryvaSend } from "@/models/beryva/BeryvaSend";
import { createPaymentNotification } from "@/server/services/notification.service";
import { fmtAsset } from "@/server/beryva/send/views";
import { walletAsset } from "@/lib/beryva/networks";

/**
 * Phase I-5: payment notifications. The sender hears when their send went
 * out, confirmed or failed; the recipient when it arrives (confirmed).
 * Each one exactly once per history row (createPaymentNotification's
 * dedupe key), however many times the status is checked.
 */
const detail = (event: string, asset: IBeryvaSend["asset"], amount: string) => `${event}|${fmtAsset(asset, amount)}|${walletAsset(asset)!.symbol}`;

export async function notifyPayment(send: IBeryvaSend, event: "sent" | "confirmed" | "failed"): Promise<void> {
  // Phase I-6: an approval is a step of a swap (its screen shows it live); a swap has its own wording.
  // Phase W-2: tips and purchases are announced when the program's event confirms them.
  if (send.kind === "approve" || send.kind === "name" || send.kind === "creator" || send.kind === "p2p") return;
  // Phase I-7: a delivery from Beryva's test treasury is announced by its naira buy instead.
  if (send.naira?.role === "buy") return;
  if (send.kind === "swap") return notifySwap(send, event);
  await connectToDatabase();
  const out = await BeryvaTransfer.findOne({ userId: send.userId, sendId: send._id, direction: "out" }).select("_id").lean();
  if (!out && event !== "failed") return;
  await createPaymentNotification({
    userId: send.userId,
    event,
    detail: detail(event, send.asset, send.amount),
    transferId: out?._id ?? send._id,
  });
  if (event === "confirmed") {
    const incoming = await BeryvaTransfer.find({ sendId: send._id, direction: "in" }).lean();
    for (const row of incoming) await notifyArrival(row);
  }
}

/** Phase I-6: "swap_confirmed|0.01|ETH|25.31|USDC" (the payout is the quote until the receipt says). */
async function notifySwap(send: IBeryvaSend, event: "sent" | "confirmed" | "failed"): Promise<void> {
  await connectToDatabase();
  const s = send.swap;
  if (!s) return;
  const out = await BeryvaTransfer.findOne({ userId: send.userId, sendId: send._id, direction: "out" }).select("_id").lean();
  if (!out && event !== "failed") return;
  const amountOut = s.actualOut ?? s.quotedOut;
  await createPaymentNotification({
    userId: send.userId,
    event: `swap_${event}`,
    detail: `swap_${event}|${fmtAsset(s.from, s.amountIn)}|${s.from}|${fmtAsset(s.to, amountOut, 6)}|${s.to}`,
    transferId: out?._id ?? send._id,
  });
}

/** Crypto arrived in someone's Beryva wallet. Once per row; old arrivals found by a first chain read are skipped by the caller. */
export async function notifyArrival(row: Pick<IBeryvaTransfer, "_id" | "userId" | "asset" | "amount" | "counterpartyUserId" | "notifiedAt">): Promise<void> {
  if (row.notifiedAt) return;
  const claimed = await BeryvaTransfer.updateOne({ _id: row._id, notifiedAt: null }, { $set: { notifiedAt: new Date() } });
  if (claimed.modifiedCount === 0) return;
  const from = row.counterpartyUserId && !row.counterpartyUserId.equals(row.userId as Types.ObjectId) ? row.counterpartyUserId : null;
  await createPaymentNotification({
    userId: row.userId,
    actorId: from,
    event: from ? "received_from" : "received",
    detail: detail(from ? "received_from" : "received", row.asset, row.amount),
    transferId: row._id,
  });
}
