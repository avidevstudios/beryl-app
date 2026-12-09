"use client";

import { useEffect, useMemo, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { TopBar } from "@/components/ui/top-bar";
import { CoinGlyph, shortNetwork } from "@/components/beryva/coin-glyph";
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
    <div className="mx-auto flex w-full max-w-2xl flex-col px-5 pb-6 pt-6">
      <TopBar
        size="sub"
        title={meta.name}
        backHref="/wallet"
        backLabel="Back to Wallet"
        actions={<span className="rounded-[12px] bg-accent/10 px-2.5 py-[5px] text-[11px] font-semibold text-accent">{shortNetwork(meta.network)}</span>}
      />
      <p className="mt-3 flex flex-wrap items-center gap-2">
        <span className="text-[13px] text-text-muted">{WALLET_NETWORKS[meta.network].name}</span>
        <span className="flex-1" />
        <TestnetBadge />
        {keyStatus?.hasWallet && <LockBadge locked={locked} />}
      </p>

      {/* Phase UI: the Coin design. Your balance first, then the price card, then Send, Receive, Swap. */}
      <section aria-labelledby="balance-title" className="mt-4 flex items-center gap-3">
        <h2 id="balance-title" className="sr-only">
          Your balance
        </h2>
        <CoinGlyph symbol={meta.symbol} size={48} />
        {assets.isLoading || !mine ? (
          <Skeleton className="h-8 w-40" />
        ) : mine.ok ? (
          <div className="min-w-0">
            <p className="text-[28px] font-extrabold leading-tight tabular-nums text-text">
              {mine.formatted} {meta.symbol}
            </p>
            {value !== null && <p className="text-[13px] tabular-nums text-text-muted">{formatMoney(value, currency)} if it were real</p>}
          </div>
        ) : (
          <p role="alert" className="text-sm text-danger">
            {mine.error}
          </p>
        )}
      </section>

      <section aria-labelledby="price-title" className="mt-[18px] flex flex-col gap-3 rounded-card border border-border bg-surface p-4">
        <h2 id="price-title" className="sr-only">
          Price
        </h2>
        <div className="flex flex-wrap items-start justify-between gap-3">
          {prices.isLoading ? (
            <Skeleton className="h-9 w-40" />
          ) : p ? (
            <div className="flex flex-col">
              <span className="text-xs text-text-muted">Price of real {meta.symbol}</span>
              <p className="text-xl font-extrabold tabular-nums text-text">{formatMoney(p.price, currency)}</p>
              {p.change24h !== null && (
                <span className={cn("text-[13px] font-semibold tabular-nums", p.change24h > 0 ? "text-accent" : p.change24h < 0 ? "text-danger" : "text-text-muted")}>
                  {formatPercent(p.change24h)} <span className="font-normal text-text-muted">in 24 hours</span>
                </span>
              )}
            </div>
          ) : (
            <p role="alert" className="text-sm text-text">
              {prices.error instanceof ApiError ? prices.error.message : "Prices aren't available right now."}
            </p>
          )}
          <CurrencyToggle value={currency} onChange={setCurrency} />
        </div>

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
        <Tabs
          label="Chart range"
          variant="chips"
          className="justify-between"
          items={CHART_RANGE_KEYS.map((k) => ({ value: k, label: CHART_RANGES[k].label }))}
          value={range}
          onChange={(v) => setRange(v as ChartRange)}
        />
        {currency === "ngn" && points.length > 0 && <p className="text-[11px] text-text-muted">The naira chart uses today&apos;s indicative rate for every point.</p>}
        {prices.data && <PriceSourceNote prices={prices.data.prices} currency={currency} />}
        <p className="text-[11px] text-text-muted">{TEST_COINS_NOTE}</p>
      </section>

      <div className="mt-3.5 grid grid-cols-3 gap-2.5">
        <a href={`/wallet/send?asset=${asset.toLowerCase()}`} className={buttonVariants({ size: "lg", className: "px-2" })}>
          Send
        </a>
        <a href={`/wallet/receive/${asset.toLowerCase()}`} className={buttonVariants({ size: "lg", variant: "light", className: "px-2" })}>
          Receive
        </a>
        {swappable ? (
          <a href={`/wallet/swap?from=${asset.toLowerCase()}`} className={buttonVariants({ size: "lg", variant: "secondary", className: "px-2" })}>
            Swap
          </a>
        ) : (
          <span className="flex h-[52px] items-center justify-center rounded-full border border-dashed border-line/20 px-2 text-center text-xs text-text-muted">
            Swap: coming later
          </span>
        )}
      </div>

      <section aria-labelledby="asset-history-title" className="flex flex-col">
        <div className="mt-[22px] flex items-center">
          <h2 id="asset-history-title" className="section-label flex-1">
            {meta.symbol} history
          </h2>
          <a href="/wallet/history" className="inline-flex min-h-tap items-center px-2 text-[13px] font-semibold text-accent-text hover:text-accent-hover">
            See all
          </a>
        </div>
        {history.isLoading || !unlocked ? (
          <SkeletonList rows={2} label="Loading history" />
        ) : items.length === 0 ? (
          <p className="card-list py-4 text-sm text-text-muted">No {meta.symbol} sends, swaps or arrivals yet.</p>
        ) : (
          <ul className="card-list">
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
