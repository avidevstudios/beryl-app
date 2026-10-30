"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowLeftRight, History, KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Notice } from "@/components/ui/notice";
import { SkeletonList } from "@/components/ui/skeleton";
import { Tabs } from "@/components/ui/tabs";
import { TestnetBadge } from "@/components/beryva/testnet";
import { LockBadge } from "@/components/beryva/keys/parts";
import { DirectionIcon, TxStatusBadge, formatWhen, shortAddress } from "@/components/beryva/send/parts";
import { isLockedError, unlockPath, useAutoLock, useKeyStatus } from "@/hooks/beryva/use-keys";
import { useHistory } from "@/hooks/beryva/use-send";
import { ApiError } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import type { TransferView, WalletAssetKeyView } from "@/types/beryva";
import type { NairaActivityView } from "@/types/beryva-naira";
import { NairaRow } from "@/components/beryva/naira/naira-row";

/**
 * Phase I-5: one history for ETH, USDC, SOL and BTC, in and out, newest
 * first, with filters by asset and direction. Each row opens its receipt.
 *
 * Phase I-7: naira too (deposits, transfers, bank transfers, buys and
 * sells), with its own NGN filter.
 */
type AssetFilter = "all" | WalletAssetKeyView | "NGN";
type DirectionFilter = "all" | "in" | "out";

const NETWORK_NAMES: Record<string, string> = { solana: "Solana devnet", bitcoin: "Bitcoin signet", sepolia: "Ethereum Sepolia" };

export function HistoryScreen() {
  const status = useKeyStatus();
  useAutoLock(status.data?.status.unlock ?? null);
  const [asset, setAsset] = useState<AssetFilter>("all");
  const [direction, setDirection] = useState<DirectionFilter>("all");
  const history = useHistory({ asset: asset === "all" ? undefined : asset, direction: direction === "all" ? undefined : direction }, Boolean(status.data?.status.unlocked || !status.data?.status.hasWallet));
  const items = history.data?.pages.flatMap((p) => p.items) ?? [];
  const unavailable = history.data?.pages[0]?.unavailable ?? [];
  const indexed = history.data?.pages[0]?.indexed ?? false;

  useEffect(() => {
    if (isLockedError(history.error) || (status.data?.status.hasWallet && !status.data.status.unlocked)) window.location.replace(unlockPath("/wallet/history"));
  }, [history.error, status.data]);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 py-6">
      <div className="flex flex-wrap items-center gap-2">
        <a href="/wallet" className="inline-flex min-h-tap items-center gap-1.5 rounded text-sm font-medium text-text hover:underline">
          <ArrowLeft className="h-5 w-5" aria-hidden="true" /> Wallet
        </a>
        <span className="flex-1" />
        <TestnetBadge />
        {status.data?.status.hasWallet && <LockBadge locked={false} />}
      </div>
      <h1 className="font-display text-xl font-semibold text-text">History</h1>

      <div className="flex flex-col gap-2">
        <Tabs
          label="Asset"
          items={[{ value: "all", label: "All" }, ...(["NGN", "ETH", "USDC", "SOL", "BTC"] as const).map((k) => ({ value: k, label: k }))]}
          value={asset}
          onChange={(v) => setAsset(v as AssetFilter)}
        />
        <Tabs
          label="Direction"
          items={[
            { value: "all", label: "In and out" },
            { value: "in", label: "Received" },
            { value: "out", label: "Sent" },
          ]}
          value={direction}
          onChange={(v) => setDirection(v as DirectionFilter)}
        />
      </div>

      {unavailable.length > 0 && (
        <Notice title={`Couldn't reach ${unavailable.map((n) => NETWORK_NAMES[n] ?? n).join(" and ")} just now`}>
          Transfers already known are listed. Try again in a minute for the newest ones.
        </Notice>
      )}

      {history.isLoading ? (
        <SkeletonList rows={5} label="Loading history" />
      ) : history.isError && !isLockedError(history.error) ? (
        <div role="alert" className="flex flex-col items-start gap-2 text-sm text-danger">
          {history.error instanceof ApiError ? history.error.message : "Couldn't load your history."}
          <Button size="sm" variant="secondary" onClick={() => void history.refetch()}>
            Try again
          </Button>
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<History aria-hidden="true" />}
          title="Nothing here yet"
          description={asset === "all" && direction === "all" ? "Sends and test coins you receive show up here." : "Nothing matches these filters."}
        />
      ) : (
        <ul className="flex flex-col">
          {items.map((t) => (
            <li key={t.transferId}>
              <TransferRow transfer={t} />
            </li>
          ))}
        </ul>
      )}
      {history.hasNextPage && (
        <Button variant="secondary" className="self-center" loading={history.isFetchingNextPage} loadingText="Loading…" onClick={() => void history.fetchNextPage()}>
          Show older
        </Button>
      )}
      {!indexed && history.data && (
        <p className="text-sm text-text-muted">
          Test ETH sent to you from outside BitKorra shows in your balance, but not here: listing it needs an indexing service that isn&apos;t set up on this server.
        </p>
      )}
    </div>
  );
}

/** Phase I-6: a swap (one line naming both coins) or its USDC approval. */
function SwapRow({ transfer: t }: { transfer: TransferView }) {
  const sw = t.swap;
  const approve = t.kind === "approve";
  const title = approve ? "USDC approval for BitKorra Swap" : sw ? `Swapped ${sw.from} for ${sw.to}` : "Swap";
  const amount = approve
    ? `${t.amountFormatted} USDC allowed`
    : sw && t.direction === "in"
      ? `+${sw.final ? "" : "about "}${sw.amountOutFormatted} ${sw.to}`
      : sw
        ? `${sw.amountInFormatted} ${sw.from} for ${sw.final ? "" : "about "}${sw.amountOutFormatted} ${sw.to}`
        : `${t.amountFormatted} ${t.symbol}`;
  return (
    <Link
      href={`/wallet/tx/${t.transferId}`}
      className="flex min-h-[72px] items-center gap-3 border-b-hairline border-border px-1 py-3 hover:bg-surface/60"
      aria-label={`${title}: ${amount}, ${t.status}`}
    >
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-surface-raised text-text" aria-hidden="true">
        {approve ? <KeyRound className="h-5 w-5" /> : <ArrowLeftRight className="h-5 w-5" />}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-baseline justify-between gap-2">
          <span className="truncate text-base font-medium text-text">{title}</span>
          <span className="shrink-0 text-right text-sm font-medium tabular-nums text-text">{amount}</span>
        </span>
        <span className="flex items-center justify-between gap-2">
          <span className="truncate text-sm text-text-muted">{formatWhen(t.at)}</span>
          <TxStatusBadge status={t.status} confirmations={t.status === "confirmed" ? undefined : t.confirmations} />
        </span>
      </span>
    </Link>
  );
}

export function TransferRow({ transfer: t }: { transfer: TransferView | NairaActivityView }) {
  // Phase I-7: a naira operation in the same list.
  if (t.kind === "naira") return <NairaRow item={t} />;
  if (t.kind === "swap" || t.kind === "approve") return <SwapRow transfer={t} />;
  const who = t.counterparty?.name ?? shortAddress(t.direction === "in" ? t.from : t.to);
  return (
    <Link
      href={`/wallet/tx/${t.transferId}`}
      className="flex min-h-[72px] items-center gap-3 border-b-hairline border-border px-1 py-3 hover:bg-surface/60"
      aria-label={`${t.direction === "in" ? "Received" : "Sent"} ${t.amountFormatted} ${t.symbol} ${t.direction === "in" ? "from" : "to"} ${who}, ${t.status}`}
    >
      <DirectionIcon direction={t.direction} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-baseline justify-between gap-2">
          <span className="truncate text-base font-medium text-text">
            {/* Phase W-2: "Tip from", "Paid post to". Phase I-8: "P2P P-1234: locked in escrow". */}
            {t.p2p ? `P2P ${t.p2p.ref}: ${t.p2p.label}` : <>{t.creator ? `${t.creator.label} ${t.direction === "in" ? "from" : "to"}` : t.direction === "in" ? "From" : "To"} {who}</>}
          </span>
          <span className={cn("shrink-0 font-medium tabular-nums", t.direction === "in" ? "text-success" : "text-text")}>
            {t.direction === "in" ? "+" : "−"}
            {t.amountFormatted} {t.symbol}
          </span>
        </span>
        <span className="flex items-center justify-between gap-2">
          <span className="truncate text-sm text-text-muted">{formatWhen(t.at)}</span>
          <TxStatusBadge status={t.status} confirmations={t.status === "confirmed" ? undefined : t.confirmations} />
        </span>
      </span>
    </Link>
  );
}
