import type { SendView } from "@/types/beryva";

/**
 * Where a confirmed step goes next: the confirm key page (real wallets) and
 * the demo confirm page (Phase DEMO) both use it, so they always agree.
 */
export function afterConfirmPath(send: Pick<SendView, "kind" | "sendId" | "transferId" | "p2p" | "creator" | "naira">): string {
  // Phase W-1: back to Names, which follows the change until it confirms.
  if (send.kind === "name") return `/wallet/names?step=${send.sendId}`;
  // Phase I-8: back to the order, which follows the step until it confirms.
  if (send.kind === "p2p" && send.p2p) return `/wallet/p2p/order/${send.p2p.orderId}`;
  // Phase W-2: a tip or purchase goes to its payment page (the next step or the receipt); a paid-post step to the creator page.
  if (send.kind === "creator") return send.creator?.paymentId ? `/wallet/creator/pay/${send.creator.paymentId}` : `/wallet/creator?step=${send.sendId}`;
  // Phase I-6: after an approval, back to the swap (which follows it until it confirms).
  if (send.kind === "approve") return `/wallet/swap?approval=${send.sendId}`;
  // Phase I-7: a sale for naira goes back to its naira receipt.
  if (send.naira) return `/wallet/naira/op/${send.naira.opId}?done=1`;
  return send.transferId ? `/wallet/tx/${send.transferId}?sent=1` : "/wallet/history";
}
