"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowDownToLine, ArrowLeft, ArrowLeftRight, ArrowUpRight, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton, SkeletonList } from "@/components/ui/skeleton";
import { Tabs } from "@/components/ui/tabs";
import { TestnetBadge } from "@/components/beryva/testnet";
import { LockBadge } from "@/components/beryva/keys/parts";
import { TransferRow } from "@/components/beryva/send/history-screen";
import { PriceChart } from "@/components/beryva/prices/price-chart";
import { CurrencyToggle, PriceSourceNote } from "@/components/beryva/prices/portfolio";
import { isLockedError, unlockPath, useAutoLock, useKeyStatus, useWalletAssets } from "@/hooks/beryva/use-keys";
import { priceOf, useChart, useCurrency, usePrices } from "@/hooks/beryva/use-prices";
import { useHistory } from "@/hooks/beryva/use-send";
import { ApiError } from "@/lib/api-client";
import { formatMoney, formatPercent, holdingValue } from "@/lib/beryva/portfolio";
import { CHART_RANGES, CHART_RANGE_KEYS, TEST_COINS_NOTE, type ChartRange } from "@/lib/beryva/price-config";
import { WALLET_NETWORKS, walletAsset } from "@/lib/beryva/networks";
import { cn } from "@/lib/utils";
import type { WalletAssetKeyView } from "@/types/beryva";

/**
 * Phase I-6: one asset's page. The real coin's price (NGN or USD) and its
 * 24-hour change, a price chart (24H, 7D, 1M, 1Y), your balance and what
 * it would be worth (display only: test coins have no value), Send,
 * Receive and Swap, and this asset's history.
 *
 * Wallet area rules (DESIGN_SPEC.md section 9): test network badge, lock
 * badge, solid surfaces, no glass.
 */
const outline = "inline-flex h-11 items-center gap-1.5 rounded border-hairline border-border-control px-4 text-sm font-medium text-text hover:bg-surface-raised";

export function AssetScreen({ asset }: { asset: WalletAssetKeyView }) {
  const meta = walletAsset(asset)!;
  const status = useKeyStatus();
  const keyStatus = status.data?.status;
  useAutoLock(keyStatus?.unlock ?? null);
  const unlocked = Boolean(keyStatus?.unlocked);
  const assets = useWalletAssets(unlocked);
  const prices = usePrices(unlocked);
  const [currency, setCurrency] = useCurrency();
  const [range, setRange] = useState<ChartRange>("24h");
  const chart = useChart(asset, range);
  const history = useHistory({ asset }, unlocked);
  const here = `/wallet/asset/${asset.toLowerCase()}`;

  const locked = Boolean(keyStatus?.hasWallet && !keyStatus.unlocked) || isLockedError(assets.error) || isLockedError(history.error);
  useEffect(() => {
    if (locked) window.location.replace(unlockPath(here));
  }, [locked, here]);

  const mine = assets.data?.assets.find((a) => a.key === asset);
  const p = priceOf(prices.data?.prices, asset, currency);
  const value = p && mine?.ok && mine.amount !== null ? holdingValue(BigInt(mine.amount), meta.decimals, p.price) : null;
  const rate = prices.data?.prices.usdToNgn ?? null;
  const points = useMemo<[number, number][]>(() => {
    const raw = chart.data?.chart.points ?? [];
    if (currency === "usd") return raw;
    return rate ? raw.map(([t, v]) => [t, v * rate] as [number, number]) : [];
  }, [chart.data, currency, rate]);
  const swappable = asset === "ETH" || asset === "USDC";
  const items = (history.data?.pages[0]?.items ?? []).slice(0, 10);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 py-6">
      <div className="flex flex-wrap items-center gap-2">
        <a href="/wallet" className="inline-flex min-h-tap items-center gap-1.5 rounded text-sm font-medium text-text hover:underline">
          <ArrowLeft className="h-5 w-5" aria-hidden="true" /> Wallet
        </a>
        <span className="flex-1" />
        <TestnetBadge />
        {keyStatus?.hasWallet && <LockBadge locked={locked} />}
      </div>

      <header className="flex flex-wrap items-end gap-3">
        <div className="flex min-w-0 flex-1 flex-col">
          <h1 className="font-display text-xl font-semibold text-text">{meta.name}</h1>
          <span className="text-sm text-text-muted">{WALLET_NETWORKS[meta.network].name}</span>
        </div>
        <CurrencyToggle value={currency} onChange={setCurrency} className="w-40" />
      </header>

      <Card as="section" aria-labelledby="price-title" className="flex flex-col gap-3">
        <h2 id="price-title" className="sr-only">
          Price
        </h2>
        {prices.isLoading ? (
          <Skeleton className="h-9 w-48" />
        ) : p ? (
          <div className="flex flex-col gap-0.5">
            <span className="text-sm text-text-muted">Price of real {meta.symbol}</span>
            <p className="font-display text-3xl font-medium tabular-nums text-text">{formatMoney(p.price, currency)}</p>
            {p.change24h !== null && (
              <span className={cn("text-sm tabular-nums", p.change24h > 0 ? "text-success" : p.change24h < 0 ? "text-danger" : "text-text-muted")}>
                {formatPercent(p.change24h)} <span className="text-text-muted">in 24 hours</span>
              </span>
            )}
          </div>
        ) : (
          <p role="alert" className="text-sm text-text">
            {prices.error instanceof ApiError ? prices.error.message : "Prices aren't available right now."}
          </p>
        )}

        <Tabs
          label="Chart range"
          items={CHART_RANGE_KEYS.map((k) => ({ value: k, label: CHART_RANGES[k].label }))}
          value={range}
          onChange={(v) => setRange(v as ChartRange)}
        />
        {chart.isLoading || (currency === "ngn" && !rate && prices.isLoading) ? (
          <Skeleton className="h-[220px] w-full" />
        ) : chart.isError || points.length === 0 ? (
          <div role="alert" className="flex flex-col items-start gap-2 text-sm text-text">
            {chart.error instanceof ApiError ? chart.error.message : "The price chart isn't available right now."}
            <Button size="sm" variant="secondary" onClick={() => void chart.refetch()}>
              Try again
            </Button>
          </div>
        ) : (
          <PriceChart points={points} currency={currency} range={range} title={`Real ${meta.symbol} price in ${currency.toUpperCase()}`} />
        )}
        {currency === "ngn" && points.length > 0 && <p className="text-xs text-text-muted">The naira chart uses today&apos;s indicative rate for every point.</p>}
        {prices.data && <PriceSourceNote prices={prices.data.prices} currency={currency} />}
      </Card>

      <Card as="section" aria-labelledby="balance-title" className="flex flex-col gap-3">
        <h2 id="balance-title" className="font-medium text-text">
          Your balance
        </h2>
        {assets.isLoading || !mine ? (
          <Skeleton className="h-7 w-40" />
        ) : mine.ok ? (
          <div className="flex flex-col gap-0.5">
            <p className="font-display text-2xl font-medium tabular-nums text-text">
              {mine.formatted} <span className="text-base text-text-muted">{meta.symbol}</span>
            </p>
            {value !== null && <p className="text-sm tabular-nums text-text">{formatMoney(value, currency)} if it were real</p>}
          </div>
        ) : (
          <p role="alert" className="text-sm text-danger">
            {mine.error}
          </p>
        )}
        <p className="flex items-start gap-2 text-sm text-text">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <span>{TEST_COINS_NOTE}</span>
        </p>
        <div className="flex flex-wrap gap-2">
          <a href={`/wallet/send?asset=${asset.toLowerCase()}`} className={outline}>
            <ArrowUpRight className="h-4 w-4" aria-hidden="true" /> Send
          </a>
          <a href={`/wallet/receive/${asset.toLowerCase()}`} className={outline}>
            <ArrowDownToLine className="h-4 w-4" aria-hidden="true" /> Receive
          </a>
          {swappable ? (
            <a href={`/wallet/swap?from=${asset.toLowerCase()}`} className={outline}>
              <ArrowLeftRight className="h-4 w-4" aria-hidden="true" /> Swap
            </a>
          ) : (
            <span className="inline-flex h-11 items-center gap-1.5 px-2 text-sm text-text-muted">
              <ArrowLeftRight className="h-4 w-4" aria-hidden="true" /> Swap: coming later
            </span>
          )}
        </div>
      </Card>

      <section aria-labelledby="asset-history-title" className="flex flex-col gap-2">
        <div className="flex items-center gap-3">
          <h2 id="asset-history-title" className="font-medium text-text">
            {meta.symbol} history
          </h2>
          <span className="flex-1" />
          <a href="/wallet/history" className="inline-flex min-h-tap items-center px-2 text-sm font-medium text-accent-text hover:underline">
            See all
          </a>
        </div>
        {history.isLoading || !unlocked ? (
          <SkeletonList rows={2} label="Loading history" />
        ) : items.length === 0 ? (
          <p className="text-sm text-text-muted">No {meta.symbol} sends, swaps or arrivals yet.</p>
        ) : (
          <ul className="flex flex-col">
            {items.map((t) => (
              <li key={t.transferId}>
                <TransferRow transfer={t} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
