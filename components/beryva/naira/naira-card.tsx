"use client";

import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useNairaSummary } from "@/hooks/beryva/use-naira";
import { formatNaira } from "@/lib/beryva/naira/money";
import type { KeyStatusView } from "@/types/beryva";

/** The wallet home shows the naira card to an unlocked wallet, never to a demo account (naira isn't part of the demo). */
export function showNairaCard(status: Pick<KeyStatusView, "hasWallet" | "unlocked" | "demo">): boolean {
  return status.hasWallet && status.unlocked && !status.demo;
}

/**
 * Phase I-7: the naira balance on the wallet home, next to the crypto portfolio. Opens /wallet/naira.
 * Phase UI: the Main design's naira card: balance with the Sandbox word, "Open naira" on the pale pill.
 */
export function NairaCard({ enabled }: { enabled: boolean }) {
  const summary = useNairaSummary(enabled);
  const s = summary.data?.summary;
  if (summary.isError) return null;
  return (
    <a href="/wallet/naira" className="block rounded-xl border border-border bg-surface p-4 transition-colors duration-fast hover:bg-surface-raised">
      <span className="flex items-center justify-between gap-3">
        <span className="flex min-w-0 flex-col">
          <span className="flex flex-wrap items-center gap-2 text-[13px] text-text-muted">
            Naira balance
            <Badge tone="warning">{s?.modes.accounts.mode === "sandbox" ? "Sandbox" : "Simulated"}</Badge>
          </span>
          {s ? <span className="mt-1 text-2xl font-extrabold tabular-nums text-text">{formatNaira(s.balance)}</span> : <Skeleton className="mt-1 h-8 w-32" />}
        </span>
        <span aria-hidden="true" className="flex h-10 shrink-0 items-center rounded-full bg-light px-4 text-[13px] font-bold text-on-accent">
          Open naira
        </span>
        <span className="sr-only">Open naira</span>
      </span>
      <span className="mt-2 block text-xs text-text-2">
        {!s ? " " : s.account ? `${s.account.bankName} ${s.account.accountNumber}` : s.kyc.tier < 1 ? "Verify your phone to get a naira account." : "Get your naira account number."}
      </span>
    </a>
  );
}
