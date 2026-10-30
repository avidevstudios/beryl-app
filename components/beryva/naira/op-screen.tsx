"use client";

import { useEffect } from "react";
import { ArrowLeft, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { LockBadge } from "@/components/beryva/keys/parts";
import { CopyableCode, ExplorerLink, PersonLine, ReviewList, ReviewRow } from "@/components/beryva/send/parts";
import { KIND_LABEL, NairaDirectionIcon, NairaStatusBadge } from "@/components/beryva/naira/parts";
import { Badge } from "@/components/ui/badge";
import { isLockedError, unlockPath, useAutoLock, useKeyStatus } from "@/hooks/beryva/use-keys";
import { useNairaOp } from "@/hooks/beryva/use-naira";
import { ApiError } from "@/lib/api-client";
import type { NairaOpView } from "@/types/beryva-naira";

/**
 * Phase I-7: one naira operation's status and receipt: deposits, Beryva
 * transfers, bank transfers, buys and sells, like the I-5 crypto receipt.
 * A moving one updates by itself; Share receipt uses the system share
 * sheet, or copies it.
 */
export function nairaReceiptText(op: NairaOpView, sandbox: boolean): string {
  const status = op.status === "completed" ? "Done" : op.status === "failed" ? "Failed" : op.status === "processing" ? "In progress" : op.status === "cancelled" ? "Cancelled" : "Not confirmed";
  const who = op.counterparty ? `@${op.counterparty.username}` : op.bank ? `${op.bank.accountName}, ${op.bank.bankName} ${op.bank.accountNumber}` : op.deposit?.senderName ?? null;
  return [
    `BitKorra naira receipt: ${KIND_LABEL[op.kind]}, ${op.direction === "in" ? "received" : "sent"} ${op.direction === "out" ? op.totalFormatted : op.amountFormatted}.`,
    who ? `${op.direction === "in" ? "From" : "To"}: ${who}` : null,
    op.trade ? `${op.trade.side === "buy" ? "Bought" : "Sold"}: ${op.trade.cryptoFormatted} ${op.trade.asset} at ${op.trade.rateFormatted}` : null,
    op.fee > 0 ? `Fee: ${op.feeFormatted}` : null,
    `Status: ${status}`,
    `When: ${new Date(op.createdAt).toUTCString()}`,
    `Reference: ${op.reference}`,
    sandbox ? "Sandbox: no real money." : "Simulated: no real money.",
  ]
    .filter(Boolean)
    .join("\n");
}

function statusLine(op: NairaOpView): string {
  if (op.status === "failed") return op.failure ?? "It didn't go through. Nothing moved.";
  if (op.status === "cancelled") return "It was left before it was confirmed. Nothing moved.";
  if (op.status === "draft") return "Not confirmed yet.";
  if (op.status === "processing") {
    if (op.kind === "payout") return "With the bank. This page updates by itself.";
    if (op.kind === "buy") return "Your naira is paid. The coins are on their way on the test network. This page updates by itself.";
    if (op.kind === "sell") return "Waiting for your coins to confirm on the test network. Naira is added then. This page updates by itself.";
    return "In progress. This page updates by itself.";
  }
  if (op.kind === "buy") return "Done. The coins are in your BitKorra wallet.";
  if (op.kind === "sell") return "Done. The naira is in your balance.";
  return "Done.";
}

export function NairaOpScreen({ opId, justConfirmed }: { opId: string; justConfirmed: boolean }) {
  const status = useKeyStatus();
  useAutoLock(status.data?.status.unlock ?? null);
  const q = useNairaOp(opId, Boolean(status.data?.status.unlocked));
  const { toast } = useToast();
  const op = q.data?.op;
  const sandbox = op?.provider === "monnify";

  useEffect(() => {
    if (isLockedError(q.error) || (status.data?.status.hasWallet && !status.data.status.unlocked)) window.location.replace(unlockPath(`/wallet/naira/op/${opId}`));
  }, [q.error, status.data, opId]);

  const share = async () => {
    if (!op) return;
    const text = nairaReceiptText(op, sandbox);
    try {
      if (typeof navigator.share === "function") await navigator.share({ title: "BitKorra naira receipt", text });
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
        <a href="/wallet/naira" className="inline-flex min-h-tap items-center gap-1.5 rounded text-sm font-medium text-text hover:underline">
          <ArrowLeft className="h-5 w-5" aria-hidden="true" /> Naira
        </a>
        <span className="flex-1" />
        <Badge tone="warning">{op ? (sandbox ? "Sandbox" : "Simulated") : "Sandbox"}</Badge>
        {status.data?.status.hasWallet && <LockBadge locked={false} />}
      </div>

      {q.isLoading || !op ? (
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
          {justConfirmed && op.status !== "failed" && (
            <p role="status" className="text-sm font-medium text-success">
              Confirmed.
            </p>
          )}
          <Card className="flex items-center gap-3">
            <NairaDirectionIcon direction={op.direction} />
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="font-display text-2xl font-medium tabular-nums text-text">
                {op.direction === "in" ? "+" : "−"}
                {op.direction === "out" ? op.totalFormatted : op.amountFormatted}
              </span>
              <span className="text-sm text-text-muted">{op.title}</span>
            </span>
            <NairaStatusBadge status={op.status} />
          </Card>
          <p role="status" aria-live="polite" className="text-sm text-text">
            {statusLine(op)}
          </p>
          <ReviewList>
            <ReviewRow label="Type">{KIND_LABEL[op.kind]}</ReviewRow>
            {op.counterparty && (
              <ReviewRow label={op.direction === "in" ? "From" : "To"}>
                <PersonLine person={op.counterparty} />
              </ReviewRow>
            )}
            {op.bank && (
              <ReviewRow label="To">
                <span className="flex flex-col gap-0.5">
                  <span className="font-medium">{op.bank.accountName}</span>
                  <span className="text-text-muted">
                    {op.bank.bankName}, {op.bank.accountNumber}
                  </span>
                </span>
              </ReviewRow>
            )}
            {op.deposit?.senderName && <ReviewRow label="From">{op.deposit.senderName}</ReviewRow>}
            {op.trade && (
              <>
                <ReviewRow label={op.trade.side === "buy" ? "Bought" : "Sold"}>
                  {op.trade.cryptoFormatted} {op.trade.asset} on {op.trade.network}
                </ReviewRow>
                <ReviewRow label="Rate">{op.trade.rateFormatted}</ReviewRow>
              </>
            )}
            <ReviewRow label="Amount">{op.amountFormatted}</ReviewRow>
            {op.fee > 0 && <ReviewRow label="Fee">{op.feeFormatted}</ReviewRow>}
            {op.direction === "out" && <ReviewRow label="Total">{op.totalFormatted}</ReviewRow>}
            {op.note && <ReviewRow label="Note">{op.note}</ReviewRow>}
            <ReviewRow label="When">{new Date(op.createdAt).toLocaleString()}</ReviewRow>
            <ReviewRow label="Reference">
              <CopyableCode value={op.reference} label="Reference" />
            </ReviewRow>
          </ReviewList>
          {op.trade?.explorerUrl && (
            <span className="flex flex-col gap-1">
              <ExplorerLink href={op.trade.explorerUrl} name={op.trade.asset === "BTC" ? "mempool.space" : "Etherscan"}>
                See the coins move on the test network
              </ExplorerLink>
              {op.trade.transferId && (
                <a href={`/wallet/tx/${op.trade.transferId}`} className="text-sm font-medium text-accent-text hover:underline">
                  Open the crypto receipt
                </a>
              )}
            </span>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => void share()}>
              <Share2 className="h-5 w-5" aria-hidden="true" /> Share receipt
            </Button>
          </div>
          <p className="text-sm text-text-muted">The receipt shows names and account numbers. Share it only with people who should see them.</p>
        </>
      )}
    </div>
  );
}
