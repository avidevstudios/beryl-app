"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Check, Copy, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Notice } from "@/components/ui/notice";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { TestnetBadge } from "@/components/beryva/testnet";
import { LockBadge } from "@/components/beryva/keys/parts";
import { QrCode } from "@/components/beryva/keys/qr-code";
import { isLockedError, unlockPath, useAutoLock, useKeyStatus } from "@/hooks/beryva/use-keys";
import { api, ApiError } from "@/lib/api-client";
import { WALLET_NETWORKS, walletAsset, type WalletAssetKey } from "@/lib/beryva/networks";
import type { WalletAssetView } from "@/types/beryva";

/**
 * Phase I-4: receive one asset. The address (from the server, unlocked
 * only), its QR code, the network in words, a warning against sending
 * from any other network, the explorer link and the faucets.
 */
export function ReceiveScreen({ assetKey }: { assetKey: WalletAssetKey }) {
  const meta = walletAsset(assetKey)!;
  const network = WALLET_NETWORKS[meta.network];
  const status = useKeyStatus();
  const assets = useQuery({
    queryKey: ["beryva", "keys", "assets", "addresses"],
    queryFn: () => api.get<{ assets: WalletAssetView[] }>("/api/beryva/keys/assets?balances=0"),
    retry: false,
  });
  useAutoLock(status.data?.status.unlock ?? null);
  const [copied, setCopied] = useState(false);
  const { toast } = useToast();
  const asset = assets.data?.assets.find((a) => a.key === assetKey);

  useEffect(() => {
    if (isLockedError(assets.error) || (status.data && status.data.status.hasWallet && !status.data.status.unlocked)) {
      window.location.replace(unlockPath(`/wallet/receive/${assetKey.toLowerCase()}`));
    }
  }, [assets.error, status.data, assetKey]);

  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(t);
  }, [copied]);

  const copy = async () => {
    if (!asset) return;
    try {
      await navigator.clipboard.writeText(asset.address);
      setCopied(true);
    } catch {
      toast({ title: "Couldn't copy the address", tone: "error" });
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 py-6">
      <div className="flex flex-wrap items-center gap-2">
        <a href="/wallet" className="inline-flex min-h-tap items-center gap-1.5 rounded text-sm font-medium text-text hover:underline">
          <ArrowLeft className="h-5 w-5" aria-hidden="true" /> Wallet
        </a>
        <span className="flex-1" />
        <TestnetBadge />
        <LockBadge locked={false} />
      </div>
      <h1 className="font-display text-xl font-semibold text-text">Receive {meta.name}</h1>
      <p className="text-sm text-text">
        Network: <strong>{network.name}</strong>
      </p>

      <Notice tone="warning" title={`Only send ${meta.name} on ${network.name.replace(" (test network)", "")}`}>
        Coins sent from {network.wrongNetworkExamples} can be lost. This is a test network address: never send real funds to it.
      </Notice>

      <Card className="flex flex-col items-center gap-4">
        {assets.isLoading || !asset ? (
          assets.error && !isLockedError(assets.error) ? (
            <p role="alert" className="text-sm text-danger">
              {assets.error instanceof ApiError ? assets.error.message : "Couldn't load your address. Try again."}
            </p>
          ) : (
            <>
              <Skeleton className="h-56 w-56" />
              <Skeleton className="h-4 w-64" />
            </>
          )
        ) : (
          <>
            <QrCode value={asset.address} label={`QR code of your ${meta.name} address`} />
            <code className="w-full break-all text-center font-mono text-sm text-text">{asset.address}</code>
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="secondary" onClick={() => void copy()}>
                {copied ? <Check className="h-5 w-5" aria-hidden="true" /> : <Copy className="h-5 w-5" aria-hidden="true" />}
                {copied ? "Copied" : "Copy address"}
              </Button>
              <a
                href={asset.explorerUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-tap items-center gap-1.5 rounded px-2 text-sm font-medium text-accent-text hover:underline"
              >
                View on {asset.explorerName} <ExternalLink className="h-4 w-4" aria-hidden="true" />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
            </div>
            <span aria-live="polite" className="sr-only">
              {copied ? "Address copied" : ""}
            </span>
          </>
        )}
      </Card>

      {assetKey === "USDC" && <p className="text-sm text-text">USDC uses the same address as ETH. It&apos;s Circle&apos;s test USDC on Sepolia.</p>}

      <section aria-labelledby="receive-faucets" className="flex flex-col gap-1">
        <h2 id="receive-faucets" className="font-medium text-text">
          Get free test {meta.symbol}
        </h2>
        <ul className="flex flex-col gap-1">
          {meta.faucets.map((f) => (
            <li key={f.url}>
              <a href={f.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-tap items-center gap-1.5 text-sm font-medium text-accent-text hover:underline">
                {f.name} <ExternalLink className="h-4 w-4" aria-hidden="true" />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
