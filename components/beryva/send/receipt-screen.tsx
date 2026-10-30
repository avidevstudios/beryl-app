"use client";

import { useEffect } from "react";
import { ArrowLeft, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { TestnetBadge } from "@/components/beryva/testnet";
import { LockBadge } from "@/components/beryva/keys/parts";
import { CopyableCode, DirectionIcon, ExplorerLink, PersonLine, ReviewList, ReviewRow, TxStatusBadge } from "@/components/beryva/send/parts";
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
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 py-6">
      <div className="flex flex-wrap items-center gap-2">
        <a href="/wallet/history" className="inline-flex min-h-tap items-center gap-1.5 rounded text-sm font-medium text-text hover:underline">
          <ArrowLeft className="h-5 w-5" aria-hidden="true" /> History
        </a>
        <span className="flex-1" />
        <TestnetBadge />
        {status.data?.status.hasWallet && <LockBadge locked={false} />}
      </div>

      {q.isLoading || !t ? (
        q.error && !isLockedError(q.error) ? (
          <p role="alert" className="text-sm text-danger">
            {q.error instanceof ApiError ? q.error.message : "Couldn't load this receipt."}
          </p>
        ) : (
          <Card className="flex flex-col gap-3">
            <Skeleton className="h-8 w-40" />
            <Skeleton className="h-4 w-64" />
          </Card>
        )
      ) : (
        <>
          <Card className="flex flex-col gap-3">
            <div className="flex items-center gap-3">
              <DirectionIcon direction={t.direction} />
              <div className="flex min-w-0 flex-col">
                <h1 className="font-display text-xl font-semibold text-text">
                  {t.kind === "swap" ? "Swap" : t.kind === "approve" ? "USDC approval" : t.p2p ? `P2P: ${t.p2p.label}` : t.creator ? (t.direction === "in" ? `${t.creator.label} received` : `${t.creator.label} paid`) : justSent && t.direction === "out" ? "Sent" : t.direction === "in" ? "Received" : "Sent"}
                </h1>
                {t.kind === "swap" && t.swap ? (
                  <p className="font-display text-2xl font-medium tabular-nums text-text">
                    {t.swap.amountInFormatted} <span className="text-base text-text-muted">{t.swap.from}</span> for {t.swap.final ? "" : "about "}
                    {t.swap.amountOutFormatted} <span className="text-base text-text-muted">{t.swap.to}</span>
                  </p>
                ) : (
                  <p className="font-display text-2xl font-medium tabular-nums text-text">
                    {t.amountFormatted} <span className="text-base text-text-muted">{t.symbol}</span>
                    {t.kind === "approve" && <span className="text-base text-text-muted"> allowed for BitKorra Swap</span>}
                  </p>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <TxStatusBadge status={t.status} confirmations={t.confirmations} />
            </div>
            <p role="status" aria-live="polite" className="text-sm text-text">
              {statusLine(t)}
            </p>
            {t.kind === "swap" && t.swap && !t.swap.final && t.status !== "failed" && (
              <p className="text-sm text-text-muted">The amount received is the quote until the network confirms what the pool paid.</p>
            )}
          </Card>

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

          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => void share()}>
              <Share2 className="h-5 w-5" aria-hidden="true" /> Share receipt
            </Button>
            <a
              href={t.p2p ? `/wallet/p2p/order/${t.p2p.orderId}` : t.kind === "transfer" ? "/wallet/send" : "/wallet/swap"}
              className="inline-flex h-11 items-center rounded px-3 text-sm font-medium text-accent-text hover:underline"
            >
              {t.p2p ? `Open order ${t.p2p.ref}` : t.kind === "transfer" ? "New send" : "New swap"}
            </a>
          </div>
          <p className="text-sm text-text-muted">The receipt shows addresses. Share it only with people who should see them.</p>
        </>
      )}
    </div>
  );
}
