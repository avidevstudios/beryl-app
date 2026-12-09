"use client";

import { useEffect } from "react";
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, ExternalLink, Share2 } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { TopBar } from "@/components/ui/top-bar";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { TestnetBadge } from "@/components/beryva/testnet";
import { LockBadge } from "@/components/beryva/keys/parts";
import { CopyableCode, ExplorerLink, PersonLine, ReviewList, ReviewRow, TxStatusBadge } from "@/components/beryva/send/parts";
import { isLockedError, unlockPath, useAutoLock, useKeyStatus } from "@/hooks/beryva/use-keys";
import { useTransfer } from "@/hooks/beryva/use-send";
import { ApiError } from "@/lib/api-client";
import type { TransferView } from "@/types/beryva";

/**
 * Phase I-5: one transfer's receipt: amount, asset, network, from and to
 * (with Beryl names when known), fee, time, status with the confirmation
 * count (updating by itself while it's still moving), the hash with an
 * explorer link, and "Share receipt" (the system share sheet, or a copy).
 */
export function receiptText(t: TransferView): string {
  const verb = t.direction === "in" ? "Received" : "Sent";
  const status = t.status === "confirmed" ? "Confirmed" : t.status === "failed" ? "Failed" : "Pending";
  // Phase I-6: swaps and approvals say what they were.
  const what =
    t.kind === "swap" && t.swap
      ? `Swapped ${t.swap.amountInFormatted} ${t.swap.from} for ${t.swap.final ? "" : "about "}${t.swap.amountOutFormatted} ${t.swap.to} on BitKorra Swap, ${t.network}.`
      : t.kind === "approve"
        ? `Allowed BitKorra Swap to use ${t.amountFormatted} USDC on ${t.network}.`
        : t.p2p
          ? `P2P order ${t.p2p.ref}, ${t.p2p.label}: ${t.amountFormatted} ${t.symbol} on ${t.network}.`
        : t.creator
          ? `${t.creator.label === "Tip" ? (t.direction === "in" ? "Tip received" : "Tip sent") : t.direction === "in" ? "Paid post sold" : "Paid post bought"}: ${t.amountFormatted} ${t.symbol} on ${t.network}.`
        : `${verb} ${t.amountFormatted} ${t.symbol} on ${t.network}.`;
  return [
    `BitKorra receipt: ${what}`,
    `From: ${t.from}`,
    `To: ${t.to}`,
    t.feeFormatted ? `Network fee: ${t.feeFormatted} ${t.feeSymbol}` : null,
    `Status: ${status}`,
    `When: ${new Date(t.at).toUTCString()}`,
    `Transaction: ${t.explorerUrl}`,
    "Test network: no real money value.",
  ]
    .filter(Boolean)
    .join("\n");
}

function statusLine(t: TransferView): string {
  if (t.status === "failed") return t.failure ?? "It didn't go through.";
  if (t.status === "pending") return "Waiting for the network. This page updates by itself.";
  return t.confirmations >= 32 ? "Confirmed and final." : `Confirmed in a block. ${t.confirmations} ${t.confirmations === 1 ? "confirmation" : "confirmations"} so far.`;
}

export function ReceiptScreen({ transferId, justSent }: { transferId: string; justSent: boolean }) {
  const status = useKeyStatus();
  useAutoLock(status.data?.status.unlock ?? null);
  const q = useTransfer(transferId);
  const { toast } = useToast();
  const t = q.data?.transfer;

  useEffect(() => {
    if (isLockedError(q.error) || (status.data?.status.hasWallet && !status.data.status.unlocked)) window.location.replace(unlockPath(`/wallet/tx/${transferId}`));
  }, [q.error, status.data, transferId]);

  const share = async () => {
    if (!t) return;
    const text = receiptText(t);
    try {
      if (typeof navigator.share === "function") await navigator.share({ title: "BitKorra receipt", text });
      else {
        await navigator.clipboard.writeText(text);
        toast({ title: "Receipt copied", tone: "success" });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      toast({ title: "Couldn't share the receipt", tone: "error" });
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-5 pb-6 pt-6">
      {/* Phase UI: the Tx design: the amount in the middle, then the details card and the explorer. */}
      <TopBar size="sub" title={t ? (t.kind === "swap" ? "Swap" : t.kind === "approve" ? "USDC approval" : t.p2p ? `P2P: ${t.p2p.label}` : t.creator ? (t.direction === "in" ? `${t.creator.label} received` : `${t.creator.label} paid`) : justSent && t.direction === "out" ? "Sent" : t.direction === "in" ? "Received" : "Sent") : "Transaction"} backHref="/wallet/history" backLabel="Back to Activity" />
      <p className="-mt-1 flex flex-wrap gap-2">
        <TestnetBadge />
        {status.data?.status.hasWallet && <LockBadge locked={false} />}
      </p>

      {q.isLoading || !t ? (
        q.error && !isLockedError(q.error) ? (
          <p role="alert" className="text-sm text-danger">
            {q.error instanceof ApiError ? q.error.message : "Couldn't load this receipt."}
          </p>
        ) : (
          <div className="flex flex-col items-center gap-3 py-4">
            <Skeleton className="h-16 w-16 rounded-full" />
            <Skeleton className="h-8 w-40" />
            <Skeleton className="h-4 w-64" />
          </div>
        )
      ) : (
        <>
          <section aria-label="Amount and status" className="flex flex-col items-center pt-2 text-center">
            <span
              aria-hidden="true"
              className={cn("flex h-16 w-16 items-center justify-center rounded-full", t.direction === "in" ? "bg-accent/14 text-accent" : "bg-light/10 text-light")}
            >
              {t.kind === "swap" || t.kind === "approve" ? (
                <ArrowLeftRight className="h-7 w-7" />
              ) : t.direction === "in" ? (
                <ArrowDownLeft className="h-7 w-7" />
              ) : (
                <ArrowUpRight className="h-7 w-7" />
              )}
            </span>
            {t.kind === "swap" && t.swap ? (
              <p className="mt-3.5 text-2xl font-extrabold tabular-nums text-text">
                {t.swap.amountInFormatted} {t.swap.from} for {t.swap.final ? "" : "about "}
                {t.swap.amountOutFormatted} {t.swap.to}
              </p>
            ) : (
              <p className="mt-3.5 text-[32px] font-extrabold leading-tight tabular-nums text-text">
                {t.kind === "transfer" ? (t.direction === "in" ? "+" : "−") : ""}
                {t.amountFormatted} {t.symbol}
                {t.kind === "approve" && <span className="block text-sm font-normal text-text-muted">allowed for BitKorra Swap</span>}
              </p>
            )}
            <span className="mt-3">
              <TxStatusBadge status={t.status} confirmations={t.confirmations} />
            </span>
            <p role="status" aria-live="polite" className="mt-2 text-[13px] text-text-2">
              {statusLine(t)}
            </p>
            {t.kind === "swap" && t.swap && !t.swap.final && t.status !== "failed" && (
              <p className="mt-1 text-xs text-text-muted">The amount received is the quote until the network confirms what the pool paid.</p>
            )}
          </section>

          <ReviewList>
            {t.kind === "transfer" && <ReviewRow label="Asset">{t.assetName}</ReviewRow>}
            <ReviewRow label="Network">{t.network}</ReviewRow>
            <ReviewRow label="From">
              <span className="flex flex-col gap-2">
                {t.direction === "in" && t.counterparty && <PersonLine person={t.counterparty} />}
                {t.direction === "out" && <span className="text-sm">{t.source === "linked" ? "Your linked wallet" : "Your BitKorra wallet"}</span>}
                <CopyableCode value={t.from} label="Address" />
              </span>
            </ReviewRow>
            <ReviewRow label="To">
              <span className="flex flex-col gap-2">
                {t.direction === "out" && t.counterparty && <PersonLine person={t.counterparty} />}
                {t.direction === "in" && <span className="text-sm">Your BitKorra wallet</span>}
                <CopyableCode value={t.to} label="Address" />
              </span>
            </ReviewRow>
            <ReviewRow label="Network fee">{t.feeFormatted ? `${t.feeFormatted} ${t.feeSymbol}` : t.direction === "in" ? "Paid by the sender" : "Not known yet"}</ReviewRow>
            <ReviewRow label="Time">{new Date(t.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</ReviewRow>
            <ReviewRow label="Transaction">
              <span className="flex flex-col gap-1">
                <CopyableCode value={t.hash} label="Transaction hash" />
                <ExplorerLink href={t.explorerUrl} name={t.explorerName} />
              </span>
            </ReviewRow>
          </ReviewList>

          <a href={t.explorerUrl} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "secondary", size: "lg", className: "w-full" })}>
            View on {t.explorerName} <ExternalLink className="h-4 w-4" aria-hidden="true" />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
          <div className="flex flex-wrap justify-center gap-2">
            <Button variant="ghost" onClick={() => void share()}>
              <Share2 className="h-5 w-5" aria-hidden="true" /> Share receipt
            </Button>
            <a
              href={t.p2p ? `/wallet/p2p/order/${t.p2p.orderId}` : t.kind === "transfer" ? "/wallet/send" : "/wallet/swap"}
              className="inline-flex h-11 items-center rounded-full px-3 text-sm font-semibold text-accent-text hover:text-accent-hover"
            >
              {t.p2p ? `Open order ${t.p2p.ref}` : t.kind === "transfer" ? "New send" : "New swap"}
            </a>
          </div>
          <p className="text-center text-xs text-text-muted">The receipt shows addresses. Share it only with people who should see them.</p>
        </>
      )}
    </div>
  );
}
