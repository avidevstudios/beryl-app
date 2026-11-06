"use client";

import { ArrowDownToLine, ArrowLeftRight, ArrowUpRight, AtSign, ChevronRight, HandCoins, History, Lock, ShieldCheck, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useLockNow, useWalletAssets, unlockPath } from "@/hooks/beryva/use-keys";
import { ApiError } from "@/lib/api-client";
import { ChangeLine } from "@/components/beryva/prices/portfolio";
import { priceOf } from "@/hooks/beryva/use-prices";
import { formatMoney, holdingValue, valueDayAgo } from "@/lib/beryva/portfolio";
import { walletAsset } from "@/lib/beryva/networks";
import type { Currency } from "@/lib/beryva/price-config";
import type { PricesView, WalletAssetView } from "@/types/beryva";

/**
 * Phase I-4: the Beryva in-app wallet on the Wallet screen: the four
 * assets on their test networks, each with its balance (read on the
 * server) and a Receive link.
 *
 * Phase I-5: Send on each asset, History, and the latest activity.
 *
 * Phase I-6: each asset's value and 24-hour change (test coins valued at
 * the real coin's price, for display only), its asset page, and Swap.
 */
export function InAppWallet({ assets, prices, currency, demo = false }: { assets: ReturnType<typeof useWalletAssets>; prices?: PricesView; currency: Currency; demo?: boolean }) {
  const lock = useLockNow();
  const list = assets.data?.assets ?? [];
  const error = assets.error ? (assets.error instanceof ApiError ? assets.error.message : "Couldn't load balances. Try again.") : null;

  return (
    <section aria-labelledby="in-app-wallet-title" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="in-app-wallet-title" className="font-medium text-text">
          Your BitKorra wallet
        </h2>
        <span className="flex-1" />
        <a href="/wallet/swap" className="inline-flex min-h-tap items-center gap-1.5 rounded px-2 text-sm font-medium text-accent-text hover:underline">
          <ArrowLeftRight className="h-4 w-4" aria-hidden="true" /> Swap
        </a>
        <a href="/wallet/names" className="inline-flex min-h-tap items-center gap-1.5 rounded px-2 text-sm font-medium text-accent-text hover:underline">
          <AtSign className="h-4 w-4" aria-hidden="true" /> Names
        </a>
        <a href="/wallet/creator" className="inline-flex min-h-tap items-center gap-1.5 rounded px-2 text-sm font-medium text-accent-text hover:underline">
          <HandCoins className="h-4 w-4" aria-hidden="true" /> Creator
        </a>
        <a href="/wallet/p2p" className="inline-flex min-h-tap items-center gap-1.5 rounded px-2 text-sm font-medium text-accent-text hover:underline">
          <Users className="h-4 w-4" aria-hidden="true" /> P2P
        </a>
        <a href="/wallet/history" className="inline-flex min-h-tap items-center gap-1.5 rounded px-2 text-sm font-medium text-accent-text hover:underline">
          <History className="h-4 w-4" aria-hidden="true" /> History
        </a>
        <a href="/wallet/security" className="inline-flex min-h-tap items-center gap-1.5 rounded px-2 text-sm font-medium text-accent-text hover:underline">
          <ShieldCheck className="h-4 w-4" aria-hidden="true" /> Security
        </a>
        {/* Phase DEMO: a demo wallet has no lock to open again. */}
        {!demo && (
        <Button
          size="sm"
          variant="secondary"
          loading={lock.isPending}
          loadingText="Locking…"
          onClick={() => lock.mutate(undefined, { onSettled: () => window.location.assign(unlockPath("/wallet")) })}
        >
          <Lock className="h-4 w-4" aria-hidden="true" /> Lock
        </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {assets.isLoading
          ? [0, 1, 2, 3].map((i) => (
              <li key={i}>
                <Card className="flex flex-col gap-2">
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-6 w-32" />
                </Card>
              </li>
            ))
          : list.map((a) => (
              <li key={a.key}>
                <AssetCard asset={a} prices={prices} currency={currency} />
              </li>
            ))}
      </ul>
    </section>
  );
}

function AssetCard({ asset, prices, currency }: { asset: WalletAssetView; prices?: PricesView; currency: Currency }) {
  const p = priceOf(prices, asset.key, currency);
  const value = p && asset.ok && asset.amount !== null ? holdingValue(BigInt(asset.amount), walletAsset(asset.key)!.decimals, p.price) : null;
  const change = value !== null && p?.change24h != null && p.change24h > -100 ? value - valueDayAgo(value, p.change24h) : null;
  return (
    <Card as="article" aria-label={`${asset.name} on ${asset.network}`} className="flex h-full flex-col gap-2">
      <a href={`/wallet/asset/${asset.key.toLowerCase()}`} className="group -m-1 flex min-h-tap items-start gap-2 rounded p-1 hover:bg-surface-raised">
        <span className="flex min-w-0 flex-1 flex-col">
          <h3 className="font-medium text-text group-hover:underline">{asset.name}</h3>
          <span className="text-xs text-text-muted">{asset.network}</span>
        </span>
        <ChevronRight className="h-5 w-5 shrink-0 text-text-muted" aria-hidden="true" />
        <span className="sr-only">Open {asset.symbol}: price chart and history</span>
      </a>
      {asset.ok ? (
        <div className="flex flex-col gap-0.5">
          <p className="font-display text-xl font-semibold tabular-nums text-text" title={asset.amount ? `${asset.amount} base units` : undefined}>
            {asset.formatted ?? "…"} <span className="text-sm font-normal text-text-muted">{asset.symbol}</span>
          </p>
          {value !== null && (
            <p className="text-sm tabular-nums text-text">
              {formatMoney(value, currency)} <span className="text-text-muted">(test, no real value)</span>
            </p>
          )}
          {value !== null && <ChangeLine change={change} percent={p?.change24h ?? null} currency={currency} className="text-xs" />}
        </div>
      ) : (
        <p role="alert" className="text-sm text-danger">
          {asset.error}
        </p>
      )}
      <div className="mt-auto flex flex-wrap gap-2">
        <a
          href={`/wallet/send?asset=${asset.key.toLowerCase()}`}
          className="inline-flex h-11 items-center gap-1.5 rounded border-hairline border-border-control px-4 text-sm font-medium text-text hover:bg-surface-raised"
        >
          <ArrowUpRight className="h-4 w-4" aria-hidden="true" /> Send {asset.symbol}
        </a>
        <a
          href={`/wallet/receive/${asset.key.toLowerCase()}`}
          className="inline-flex h-11 items-center gap-1.5 rounded border-hairline border-border-control px-4 text-sm font-medium text-text hover:bg-surface-raised"
        >
          <ArrowDownToLine className="h-4 w-4" aria-hidden="true" /> Receive {asset.symbol}
        </a>
      </div>
    </Card>
  );
}

/** Phase I-4: the Wallet screen before the in-app wallet exists. */
export function CreateWalletCard({ startOverReady }: { startOverReady: boolean }) {
  return (
    <Card as="section" aria-labelledby="create-wallet-title" className="flex flex-col gap-3">
      <h2 id="create-wallet-title" className="font-medium text-text">
        {startOverReady ? "Create your new BitKorra wallet" : "Create your BitKorra wallet"}
      </h2>
      <p className="text-sm text-text">
        One recovery phrase for test ETH and USDC on Sepolia, SOL on Solana devnet and BTC on Bitcoin signet. The keys are made on this device and only you hold
        them. You unlock BitKorra with a 6-digit PIN or a passkey.
      </p>
      <div className="flex flex-wrap gap-2">
        <a href="/wallet/keys/setup" className="inline-flex h-11 items-center rounded bg-accent px-4 text-sm font-medium text-on-accent hover:bg-accent-hover">
          Create wallet
        </a>
      </div>
    </Card>
  );
}
