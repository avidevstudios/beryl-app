"use client";

import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, AtSign, ChevronRight, Clock, HandCoins, Lock, ShieldCheck, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { SectionTitle } from "@/components/ui/top-bar";
import { CoinGlyph, shortNetwork } from "@/components/beryva/coin-glyph";
import { useLockNow, useWalletAssets, unlockPath } from "@/hooks/beryva/use-keys";
import { ApiError } from "@/lib/api-client";
import { priceOf } from "@/hooks/beryva/use-prices";
import { formatMoney, holdingValue } from "@/lib/beryva/portfolio";
import { walletAsset } from "@/lib/beryva/networks";
import type { Currency } from "@/lib/beryva/price-config";
import type { PricesView, WalletAssetView } from "@/types/beryva";
import { cn } from "@/lib/utils";

/**
 * Phase UI: the eight shortcuts on the wallet home (Main design): Send on the
 * pale card, the rest on dark cards with a teal icon circle.
 */
export function WalletShortcuts({ receiveAsset = "eth" }: { receiveAsset?: string }) {
  const items = [
    { href: "/wallet/send", label: "Send", icon: ArrowUpRight },
    { href: `/wallet/receive/${receiveAsset}`, label: "Receive", icon: ArrowDownLeft },
    { href: "/wallet/swap", label: "Swap", icon: ArrowLeftRight },
    { href: "/wallet/names", label: "Names", icon: AtSign },
    { href: "/wallet/p2p", label: "P2P", icon: Users },
    { href: "/wallet/creator", label: "Creator", icon: HandCoins },
    { href: "/wallet/history", label: "History", icon: Clock },
    { href: "/wallet/security", label: "Security", icon: ShieldCheck },
  ];
  return (
    <nav aria-label="Wallet shortcuts">
      <ul className="grid grid-cols-4 gap-2.5">
        {items.map(({ href, label, icon: Icon }, i) => (
          <li key={href}>
            <a
              href={href}
              className={cn(
                "flex min-h-[86px] flex-col items-center justify-center gap-2 rounded-[18px] pb-3 pt-3.5 text-xs font-semibold transition-colors duration-fast",
                i === 0 ? "bg-light text-on-accent hover:bg-white" : "border border-border bg-surface text-text hover:bg-surface-raised"
              )}
            >
              <span aria-hidden="true" className={cn("flex h-9 w-9 items-center justify-center rounded-full", i === 0 ? "bg-on-accent/12" : "bg-accent/12 text-accent")}>
                <Icon className="h-[18px] w-[18px]" />
              </span>
              {label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * Phase I-4: the Beryva in-app wallet on the Wallet screen: the four
 * assets on their test networks, each with its balance (read on the server).
 * Phase I-6: each asset's value (test coins valued at the real coin's price,
 * for display only) and its asset page.
 * Phase UI: "Your coins" from the Main design: one card with a row per coin,
 * each opening the coin's page (send, receive, swap and history are there).
 */
export function InAppWallet({ assets, prices, currency, demo = false }: { assets: ReturnType<typeof useWalletAssets>; prices?: PricesView; currency: Currency; demo?: boolean }) {
  const lock = useLockNow();
  const list = assets.data?.assets ?? [];
  const error = assets.error ? (assets.error instanceof ApiError ? assets.error.message : "Couldn't load balances. Try again.") : null;

  return (
    <section aria-labelledby="in-app-wallet-title" className="flex flex-col">
      <SectionTitle
        id="in-app-wallet-title"
        action={
          // Phase DEMO: a demo wallet has no lock to open again.
          !demo && (
            <Button
              size="sm"
              variant="secondary"
              loading={lock.isPending}
              loadingText="Locking…"
              onClick={() => lock.mutate(undefined, { onSettled: () => window.location.assign(unlockPath("/wallet")) })}
            >
              <Lock className="h-4 w-4" aria-hidden="true" /> Lock
            </Button>
          )
        }
      >
        Your coins
      </SectionTitle>
      {error && (
        <p role="alert" className="mb-2 text-sm text-danger">
          {error}
        </p>
      )}
      <ul className="card-list">
        {assets.isLoading
          ? [0, 1, 2, 3].map((i) => (
              <li key={i} className="flex items-center gap-3 py-3">
                <Skeleton className="h-10 w-10 rounded-full" />
                <span className="flex flex-1 flex-col gap-2">
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-3 w-20" />
                </span>
              </li>
            ))
          : list.map((a) => (
              <li key={a.key}>
                <CoinRow asset={a} prices={prices} currency={currency} />
              </li>
            ))}
      </ul>
    </section>
  );
}

function CoinRow({ asset, prices, currency }: { asset: WalletAssetView; prices?: PricesView; currency: Currency }) {
  const p = priceOf(prices, asset.key, currency);
  const value = p && asset.ok && asset.amount !== null ? holdingValue(BigInt(asset.amount), walletAsset(asset.key)!.decimals, p.price) : null;
  return (
    <article aria-label={`${asset.name} on ${asset.network}`}>
      <a href={`/wallet/asset/${asset.key.toLowerCase()}`} className="flex min-h-[64px] items-center gap-3 py-3 text-text">
        <CoinGlyph symbol={asset.symbol} />
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold">{asset.name}</span>
          <span className="block text-xs text-text-muted">
            {shortNetwork(asset.network)} · {asset.symbol}
          </span>
        </span>
        {asset.ok ? (
          <span className="text-right">
            <span className="block text-[15px] font-semibold tabular-nums" title={asset.amount ? `${asset.amount} base units` : undefined}>
              {asset.formatted ?? "…"}
              <span className="sr-only"> {asset.symbol}</span>
            </span>
            {value !== null && <span className="block text-xs tabular-nums text-text-muted">{formatMoney(value, currency)}</span>}
          </span>
        ) : (
          <span role="alert" className="max-w-[45%] text-right text-xs text-danger">
            {asset.error}
          </span>
        )}
        <ChevronRight className="h-[18px] w-[18px] shrink-0 text-text-muted" aria-hidden="true" />
        <span className="sr-only">Open {asset.symbol}: price chart, send, receive and history</span>
      </a>
    </article>
  );
}

/** Phase I-4: the Wallet screen before the in-app wallet exists. */
export function CreateWalletCard({ startOverReady }: { startOverReady: boolean }) {
  return (
    <Card as="section" aria-labelledby="create-wallet-title" className="flex flex-col gap-3 p-[18px]">
      <h2 id="create-wallet-title" className="text-section text-text">
        {startOverReady ? "Create your new BitKorra wallet" : "Create your BitKorra wallet"}
      </h2>
      <p className="text-sm leading-relaxed text-text-2">
        One recovery phrase for test ETH and USDC on Sepolia, SOL on Solana devnet and BTC on Bitcoin signet. The keys are made on this device and only you hold
        them. You unlock BitKorra with a 6-digit PIN or a passkey.
      </p>
      <a
        href="/wallet/keys/setup"
        className="inline-flex h-[52px] items-center justify-center rounded-full bg-accent px-6 text-[15px] font-bold text-on-accent hover:bg-accent-hover"
      >
        Create wallet
      </a>
    </Card>
  );
}
