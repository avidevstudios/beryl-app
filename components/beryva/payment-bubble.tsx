"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Check, CircleAlert, Clock, Coins } from "lucide-react";
import { usePaymentStatus } from "@/hooks/beryva/use-send";
import { formatAmount } from "@/lib/beryva/units";
import { walletAsset } from "@/lib/beryva/networks";
import { cn } from "@/lib/utils";
import { APP_BRAND, viaHandoff } from "@/lib/brand";
import type { PaymentRef } from "@/types/api";

/**
 * Phase I-5: a crypto payment inside a chat bubble: amount, asset and its
 * live status (Pending, Confirmed, Failed, always as a word). Both sides
 * see it; the status comes from Beryva (checked on the network) and
 * refreshes when the conversation's realtime topic says it changed, and
 * every 15 seconds while it's still moving. The sender and the recipient
 * can tap it to open their receipt; others in a group just see it.
 */
export function PaymentBubble({ payment, isMine }: { payment: PaymentRef; isMine: boolean }) {
  const q = usePaymentStatus(payment.paymentId);
  const { refetch } = q;
  useEffect(() => {
    const onUpdate = (e: Event) => {
      if ((e as CustomEvent<{ paymentId: string }>).detail?.paymentId === payment.paymentId) void refetch();
    };
    window.addEventListener("beryva:payment-updated", onUpdate);
    return () => window.removeEventListener("beryva:payment-updated", onUpdate);
  }, [payment.paymentId, refetch]);

  const meta = walletAsset(payment.asset);
  const amount = meta ? formatAmount(BigInt(payment.amount), meta.decimals, 8) : payment.amount;
  const view = q.data?.payment;
  const status = view?.status ?? "pending";
  const muted = "text-text-muted";
  const title = view?.isRecipient ? `Sent you ${amount} ${payment.asset}` : isMine ? `Sent ${amount} ${payment.asset}` : `Payment of ${amount} ${payment.asset}`;

  const body = (
    // Phase UI: the Chat design's payment card: a teal coin circle, the amount, the network, the status in teal.
    <span className="flex items-start gap-2.5">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent/14 text-accent" aria-hidden="true">
        <Coins className="h-[18px] w-[18px]" />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="text-[15px] font-bold">{title}</span>
        <span className={cn("text-xs", muted)}>{meta ? `${meta.name}, test network · via BitKorra` : "Test network · via BitKorra"}</span>
        <span className={cn("mt-1.5 flex items-center gap-1 text-[11px] font-semibold", status === "failed" ? "text-danger" : status === "confirmed" ? "text-accent" : "text-text-2")} aria-live="polite">
          {status === "confirmed" ? (
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
          ) : status === "failed" ? (
            <CircleAlert className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {q.isError ? "Status unavailable" : status === "confirmed" ? "Confirmed" : status === "failed" ? "Failed" : "Pending"}
        </span>
      </span>
    </span>
  );

  // Phase S-1: in Beryl the receipt opens in BitKorra, in a new tab.
  return view?.transferId ? (
    APP_BRAND === "beryl" ? (
      <a
        href={viaHandoff(`/wallet/tx/${view.transferId}`)}
        target="_blank"
        rel="noopener noreferrer"
        className="block rounded underline-offset-2 hover:underline"
        aria-label={`${title}. ${status}. Open the receipt in BitKorra (new tab)`}
      >
        {body}
      </a>
    ) : (
      <Link href={`/wallet/tx/${view.transferId}`} className="block rounded underline-offset-2 hover:underline" aria-label={`${title}. ${status}. Open the receipt`}>
        {body}
      </Link>
    )
  ) : (
    <div>{body}</div>
  );
}
