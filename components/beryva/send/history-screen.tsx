"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowLeftRight, History, KeyRound } from "lucide-react";
import { MainTopBar } from "@/components/nav/main-top-bar";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Notice } from "@/components/ui/notice";
import { SkeletonList } from "@/components/ui/skeleton";
import { Tabs } from "@/components/ui/tabs";
import { SectionLabel } from "@/components/ui/top-bar";
import { TestnetBadge } from "@/components/beryva/testnet";
import { LockBadge } from "@/components/beryva/keys/parts";
import { ActivityIcon, ActivityRow, TxStatusBadge, formatWhen, shortAddress } from "@/components/beryva/send/parts";
import { isLockedError, unlockPath, useAutoLock, useKeyStatus } from "@/hooks/beryva/use-keys";
import { useHistory } from "@/hooks/beryva/use-send";
import { ApiError } from "@/lib/api-client";
import type { TransferView, WalletAssetKeyView } from "@/types/beryva";
import type { NairaActivityView } from "@/types/beryva-naira";
import { NairaRow } from "@/components/beryva/naira/naira-row";

/**
 * Phase I-5: one history for ETH, USDC, SOL and BTC, in and out, newest
 * first, with filters by asset and direction. Each row opens its receipt.
 *
 * Phase I-7: naira too (deposits, transfers, bank transfers, buys and
 * sells), with its own NGN filter.
 *
 * Phase UI: the Activity design (docs/design/new-ui/bitkorra/Activity.html):
 * All / Received / Sent / Tips chips, rows grouped by day. The coin filter
 * stays as a second row of chips.
 */
type AssetFilter = "all" | WalletAssetKeyView | "NGN";
type KindFilter = "all" | "in" | "out" | "tips";

const NETWORK_NAMES: Record<string, string> = { solana: "Solana devnet", bitcoin: "Bitcoin signet", sepolia: "Ethereum Sepolia" };

type Item = TransferView | NairaActivityView;

const isTip = (t: Item) => t.kind !== "naira" && Boolean(t.creator);

/** "Today", "Yesterday" or "Nov 7" (with the year when it isn't this year). */
export function dayLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(now) - start(d)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
}

function groupByDay(items: Item[]): { day: string; items: Item[] }[] {
  const groups: { day: string; items: Item[] }[] = [];
  for (const t of items) {
    const day = dayLabel(t.at);
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.items.push(t);
    else groups.push({ day, items: [t] });
  }
  return groups;
}

export function HistoryScreen() {
  const status = useKeyStatus();
  useAutoLock(status.data?.status.unlock ?? null);
  const [asset, setAsset] = useState<AssetFilter>("all");
  const [kind, setKind] = useState<KindFilter>("all");
  // Received and Sent ask the server; Tips is every tip and paid post, either way, picked out of the list.
  const direction = kind === "in" || kind === "out" ? kind : undefined;
  const history = useHistory({ asset: asset === "all" ? undefined : asset, direction }, Boolean(status.data?.status.unlocked || !status.data?.status.hasWallet));
  const all = history.data?.pages.flatMap((p) => p.items) ?? [];
  const items = kind === "tips" ? all.filter(isTip) : all;
  const groups = useMemo(() => groupByDay(items), [items]);
  const unavailable = history.data?.pages[0]?.unavailable ?? [];
  const indexed = history.data?.pages[0]?.indexed ?? false;

  useEffect(() => {
    if (isLockedError(history.error) || (status.data?.status.hasWallet && !status.data.status.unlocked)) window.location.replace(unlockPath("/wallet/history"));
  }, [history.error, status.data]);

  const filtered = asset !== "all" || kind !== "all";

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col px-[22px] pb-6 pt-7">
      {/* A main tab, so no back button. */}
      <MainTopBar title={<span className="text-title-lg">Activity</span>} account bell />
      <p className="mt-2 flex flex-wrap gap-2">
        <TestnetBadge />
        {status.data?.status.hasWallet && <LockBadge locked={false} />}
      </p>

      <Tabs
        label="Show"
        className="mt-4"
        items={[
          { value: "all", label: "All" },
          { value: "in", label: "Received" },
          { value: "out", label: "Sent" },
          { value: "tips", label: "Tips" },
        ]}
        value={kind}
        onChange={(v) => setKind(v as KindFilter)}
      />
      <Tabs
        label="Coin"
        className="mt-2"
        items={[{ value: "all", label: "All coins" }, ...(["NGN", "ETH", "USDC", "SOL", "BTC"] as const).map((k) => ({ value: k, label: k }))]}
        value={asset}
        onChange={(v) => setAsset(v as AssetFilter)}
      />

      {unavailable.length > 0 && (
        <Notice className="mt-4" title={`Couldn't reach ${unavailable.map((n) => NETWORK_NAMES[n] ?? n).join(" and ")} just now`}>
          Transfers already known are listed. Try again in a minute for the newest ones.
        </Notice>
      )}

      {history.isLoading ? (
        <SkeletonList rows={5} label="Loading history" className="mt-4" />
      ) : history.isError && !isLockedError(history.error) ? (
        <div role="alert" className="mt-4 flex flex-col items-start gap-2 text-sm text-danger">
          {history.error instanceof ApiError ? history.error.message : "Couldn't load your history."}
          <Button size="sm" variant="secondary" onClick={() => void history.refetch()}>
            Try again
          </Button>
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<History aria-hidden="true" />}
          title="Nothing here yet"
          description={filtered ? "Nothing matches these filters." : "Sends and test coins you receive show up here."}
        />
      ) : (
        groups.map((g) => (
          <section key={g.day} aria-label={g.day}>
            <SectionLabel as="h2" className="mb-2 mt-[18px]">
              {g.day}
            </SectionLabel>
            <ul className="card-list">
              {g.items.map((t) => (
                <li key={t.transferId}>
                  <TransferRow transfer={t} timeOnly />
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
      {history.hasNextPage && (
        <Button variant="secondary" className="mt-4 self-center" loading={history.isFetchingNextPage} loadingText="Loading…" onClick={() => void history.fetchNextPage()}>
          Show older
        </Button>
      )}
      {!indexed && history.data && (
        <p className="mt-4 text-[13px] leading-relaxed text-text-muted">
          Test ETH sent to you from outside BitKorra shows in your balance, but not here: listing it needs an indexing service that isn&apos;t set up on this server.
        </p>
      )}
    </div>
  );
}

const timeOf = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** A status badge only while it still matters: pending, submitted or failed. */
function statusFor(t: TransferView) {
  return t.status === "confirmed" ? undefined : <TxStatusBadge status={t.status} confirmations={t.confirmations} />;
}

/** Phase I-6: a swap (one line naming both coins) or its USDC approval. */
function SwapRow({ transfer: t, timeOnly }: { transfer: TransferView; timeOnly?: boolean }) {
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
  const sub = approve ? "Lets BitKorra Swap use your USDC" : sw ? `${sw.amountInFormatted} ${sw.from} for ${sw.final ? "" : "about "}${sw.amountOutFormatted} ${sw.to}` : t.network;
  return (
    <ActivityRow
      href={`/wallet/tx/${t.transferId}`}
      label={`${title}: ${amount}, ${t.status}`}
      icon={<ActivityIcon tone={sw && t.direction === "in" ? "in" : "out"}>{approve ? <KeyRound /> : <ArrowLeftRight />}</ActivityIcon>}
      title={title}
      sub={sub}
      amount={sw && t.direction === "in" ? amount : approve ? `${t.amountFormatted} USDC` : sw ? `−${sw.amountInFormatted} ${sw.from}` : amount}
      amountIn={Boolean(sw && t.direction === "in")}
      time={timeOnly ? timeOf(t.at) : formatWhen(t.at)}
      status={statusFor(t)}
    />
  );
}

export function TransferRow({ transfer: t, timeOnly }: { transfer: Item; timeOnly?: boolean }) {
  // Phase I-7: a naira operation in the same list.
  if (t.kind === "naira") return <NairaRow item={t} timeOnly={timeOnly} />;
  if (t.kind === "swap" || t.kind === "approve") return <SwapRow transfer={t} timeOnly={timeOnly} />;
  const who = t.counterparty?.name ?? shortAddress(t.direction === "in" ? t.from : t.to);
  const inbound = t.direction === "in";
  // Phase W-2: "Tip from", "Paid post to". Phase I-8: "P2P P-1234: locked in escrow".
  const title = t.p2p ? `P2P ${t.p2p.ref}` : t.creator ? `${t.creator.label} ${inbound ? "from" : "to"} ${who}` : `${inbound ? "Received" : "Sent"} ${t.symbol}`;
  const sub = t.p2p ? t.p2p.label : t.creator ? `${t.network} · on Beryl` : `${inbound ? "From" : "To"} ${who}`;
  return (
    <ActivityRow
      href={`/wallet/tx/${t.transferId}`}
      label={`${inbound ? "Received" : "Sent"} ${t.amountFormatted} ${t.symbol} ${inbound ? "from" : "to"} ${who}, ${t.status}`}
      icon={<ActivityIcon tone={t.creator && !inbound ? "tip" : t.direction} />}
      title={title}
      sub={sub}
      amount={`${inbound ? "+" : "−"}${t.amountFormatted} ${t.symbol}`}
      amountIn={inbound}
      time={timeOnly ? timeOf(t.at) : formatWhen(t.at)}
      status={statusFor(t)}
    />
  );
}
