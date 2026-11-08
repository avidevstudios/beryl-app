"use client";

import { ChevronRight } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useNairaSummary } from "@/hooks/beryva/use-naira";
import { formatNaira } from "@/lib/beryva/naira/money";
import type { KeyStatusView } from "@/types/beryva";

/** The wallet home shows the naira card to an unlocked wallet, never to a demo account (naira isn't part of the demo). */
export function showNairaCard(status: Pick<KeyStatusView, "hasWallet" | "unlocked" | "demo">): boolean {
  return status.hasWallet && status.unlocked && !status.demo;
}

/** Phase I-7: the naira balance on the wallet home, next to the crypto portfolio. Opens /wallet/naira. */
export function NairaCard({ enabled }: { enabled: boolean }) {
  const summary = useNairaSummary(enabled);
  const s = summary.data?.summary;
  if (summary.isError) return null;
  return (
    <a href="/wallet/naira" className="block rounded-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-text">
      <Card className="flex items-center gap-3 hover:bg-surface-raised">
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex flex-wrap items-center gap-2 text-sm text-text-muted">
            Naira balance
            <Badge tone="warning">{s?.modes.accounts.mode === "sandbox" ? "Sandbox" : "Simulated"}</Badge>
          </span>
          {s ? (
            <span className="font-display text-2xl font-semibold tabular-nums text-text">{formatNaira(s.balance)}</span>
          ) : (
            <Skeleton className="h-8 w-32" />
          )}
          <span className="text-sm text-text-muted">
            {!s ? " " : s.account ? `${s.account.bankName} ${s.account.accountNumber}` : s.kyc.tier < 1 ? "Verify your phone to get a naira account" : "Get your naira account number"}
          </span>
        </span>
        <ChevronRight className="h-5 w-5 shrink-0 text-text-muted" aria-hidden="true" />
        <span className="sr-only">Open naira</span>
      </Card>
    </a>
  );
}
