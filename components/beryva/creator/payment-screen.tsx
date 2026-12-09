"use client";

import { TopBar } from "@/components/ui/top-bar";

import { Card } from "@/components/ui/card";
import { Notice } from "@/components/ui/notice";
import { SkeletonList } from "@/components/ui/skeleton";
import { TestnetBadge } from "@/components/beryva/testnet";
import { ExplorerLink, ReviewList, ReviewRow, TxStatusBadge } from "@/components/beryva/send/parts";
import { usePayment } from "@/hooks/beryva/use-creator";
import { ApiError } from "@/lib/api-client";

/**
 * Phase W-2: one tip or purchase: its steps (on Sepolia a USDC payment
 * first approves exactly its amount), then the receipt once the program's
 * own event confirms it.
 */
const FAILURES: Record<string, string> = {
  reverted: "The network refused it. Only the network fee was paid.",
  mismatch: "That transaction didn't make this payment. Nothing was recorded.",
  not_found: "The network never saw it. Check your wallet's activity.",
  approval_failed: "The USDC approval didn't go through. Nothing was paid.",
};

export function PaymentScreen({ paymentId }: { paymentId: string }) {
  const q = usePayment(paymentId);
  const p = q.data?.payment;
  const next = p?.method === "beryva" && p.status === "draft" ? p.steps.find((s) => s.status === "draft") : undefined;
  const moving = p?.steps.some((s) => s.status === "pending" || s.status === "broadcasting");
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-5 pb-6 pt-6">
      <TopBar title={p ? (p.kind === "tip" ? `Tip to ${p.creator.name}` : `Paid post by ${p.creator.name}`) : "Payment"} backHref="/wallet" backLabel="Back to Wallet" />
      <div className="-mt-1 flex flex-wrap gap-2">
        <TestnetBadge />
      </div>
      {q.isLoading ? (
        <SkeletonList rows={3} label="Loading the payment" />
      ) : !p ? (
        <Notice tone="warning" title="Couldn't load this payment">
          {q.error instanceof ApiError ? q.error.message : "Try again in a minute."}
        </Notice>
      ) : (
        <>
          <Card className="flex flex-col gap-3" aria-live="polite">
            <span className="flex items-center gap-2 text-sm text-text">
              Status <TxStatusBadge status={p.status === "draft" ? "pending" : p.status === "cancelled" ? "failed" : p.status} />
            </span>
            {p.status === "draft" && next && (
              <>
                <p className="text-sm text-text">
                  {next.action === "approve" ? "Step 1 of 2: allow exactly this much test USDC for this payment." : p.steps.length > 1 ? "Step 2 of 2: the payment." : "Confirm it with your BitKorra lock."}
                </p>
                <a href={`/wallet/keys/send/${next.sendId}`} className="inline-flex h-11 items-center justify-center gap-2 self-start rounded-full bg-accent px-5 text-sm font-bold text-on-accent hover:bg-accent-hover">
                  Continue
                </a>
              </>
            )}
            {p.status === "draft" && !next && moving && <p className="text-sm text-text">Waiting for the network…</p>}
            {p.status === "failed" && <p className="text-sm text-text">{FAILURES[p.failureReason ?? ""] ?? "It didn't go through."}</p>}
            {p.status === "confirmed" && p.kind === "purchase" && <p className="text-sm text-text">Unlocked. Open the post to see it.</p>}
          </Card>
          <ReviewList>
            <ReviewRow label="Amount" large>
              {p.amountText}
            </ReviewRow>
            <ReviewRow label="Network">{p.chain === "solana" ? "Solana devnet" : "Ethereum Sepolia"}</ReviewRow>
            <ReviewRow label="From">
              <code className="break-all font-mono text-sm">{p.payerAddress}</code>
            </ReviewRow>
            <ReviewRow label="To">
              <span className="flex flex-col gap-1">
                <span>
                  {p.creator.name} (@{p.creator.username})
                </span>
                <code className="break-all font-mono text-sm">{p.creatorAddress}</code>
              </span>
            </ReviewRow>
            {p.note && <ReviewRow label="Note">{p.note}</ReviewRow>}
          </ReviewList>
          {p.explorerUrl && <ExplorerLink href={p.explorerUrl} name={p.chain === "solana" ? "Solana Explorer" : "Etherscan"} />}
        </>
      )}
    </div>
  );
}
