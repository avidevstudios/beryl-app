"use client";

import { ArrowDownToLine, ArrowUpRight, History, Lock, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useLockNow, useWalletAssets, unlockPath } from "@/hooks/beryva/use-keys";
import { ApiError } from "@/lib/api-client";
import type { WalletAssetView } from "@/types/beryva";

/**
 * Phase I-4: the Beryva in-app wallet on the Wallet screen: the four
 * assets on their test networks, each with its balance (read on the
 * server) and a Receive link.
 *
 * Phase I-5: Send on each asset, History, and the latest activity.
 */
export function InAppWallet({ assets }: { assets: ReturnType<typeof useWalletAssets> }) {
  const lock = useLockNow();
  const list = assets.data?.assets ?? [];
  const error = assets.error ? (assets.error instanceof ApiError ? assets.error.message : "Couldn't load balances. Try again.") : null;

  return (
    <section aria-labelledby="in-app-wallet-title" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="in-app-wallet-title" className="font-medium text-text">
          Your Beryva wallet
        </h2>
        <span className="flex-1" />
        <a href="/wallet/history" className="inline-flex min-h-tap items-center gap-1.5 rounded px-2 text-sm font-medium text-accent-text hover:underline">
          <History className="h-4 w-4" aria-hidden="true" /> History
        </a>
        <a href="/wallet/security" className="inline-flex min-h-tap items-center gap-1.5 rounded px-2 text-sm font-medium text-accent-text hover:underline">
          <ShieldCheck className="h-4 w-4" aria-hidden="true" /> Security
        </a>
        <Button
          size="sm"
          variant="secondary"
          loading={lock.isPending}
          loadingText="Locking…"
          onClick={() => lock.mutate(undefined, { onSettled: () => window.location.assign(unlockPath("/wallet")) })}
        >
          <Lock className="h-4 w-4" aria-hidden="true" /> Lock
        </Button>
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
                <AssetCard asset={a} />
              </li>
            ))}
      </ul>
    </section>
  );
}

function AssetCard({ asset }: { asset: WalletAssetView }) {
  return (
    <Card as="article" aria-label={`${asset.name} on ${asset.network}`} className="flex h-full flex-col gap-2">
      <div className="flex flex-col">
        <h3 className="font-medium text-text">{asset.name}</h3>
        <span className="text-xs text-text-muted">{asset.network}</span>
      </div>
      {asset.ok ? (
        <p className="font-display text-xl font-semibold tabular-nums text-text" title={asset.amount ? `${asset.amount} base units` : undefined}>
          {asset.formatted ?? "…"} <span className="text-sm font-normal text-text-muted">{asset.symbol}</span>
        </p>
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
        {startOverReady ? "Create your new Beryva wallet" : "Create your Beryva wallet"}
      </h2>
      <p className="text-sm text-text">
        One recovery phrase for test ETH and USDC on Sepolia, SOL on Solana devnet and BTC on Bitcoin signet. The keys are made on this device and only you hold
        them. You unlock Beryva with a 6-digit PIN or a passkey.
      </p>
      <div className="flex flex-wrap gap-2">
        <a href="/wallet/keys/setup" className="inline-flex h-11 items-center rounded bg-accent px-4 text-sm font-medium text-on-accent hover:bg-accent-hover">
          Create wallet
        </a>
      </div>
    </Card>
  );
}
