"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Copy, ExternalLink, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SectionLabel, TopBar } from "@/components/ui/top-bar";
import { cn } from "@/lib/utils";
import { Notice } from "@/components/ui/notice";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { TestnetBadge, TestnetNotice } from "@/components/beryva/testnet";
import { LockBadge } from "@/components/beryva/keys/parts";
import { QrCode } from "@/components/beryva/keys/qr-code";
import { isLockedError, unlockPath, useAutoLock, useKeyStatus } from "@/hooks/beryva/use-keys";
import { api, ApiError } from "@/lib/api-client";
import { WALLET_ASSETS, WALLET_NETWORKS, walletAsset, type WalletAssetKey } from "@/lib/beryva/networks";

const WALLET_ASSET_KEYS = WALLET_ASSETS.map((a) => a.key);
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
  // Share only where the browser has a share sheet (set after hydration).
  const [canShare, setCanShare] = useState(false);
  useEffect(() => setCanShare(typeof navigator.share === "function"), []);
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
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-[22px] pb-6 pt-7">
      {/* Phase UI: the Receive design. Coin chips, the QR on a pale tile, the address, Copy and Share. */}
      <TopBar size="sub" title={`Receive ${meta.name}`} backHref="/wallet" backLabel="Back to Wallet" />
      <p className="-mt-1 flex flex-wrap gap-2">
        <TestnetBadge />
        <LockBadge locked={false} />
      </p>

      <nav aria-label="Coin to receive" className="flex flex-wrap gap-2">
        {WALLET_ASSET_KEYS.map((k) => (
          <a
            key={k}
            href={`/wallet/receive/${k.toLowerCase()}`}
            aria-current={k === assetKey ? "page" : undefined}
            className={cn(
              "tap-target inline-flex h-9 items-center rounded-full px-3.5 text-[13px] font-semibold",
              k === assetKey ? "bg-light text-on-accent" : "border border-line/[0.16] bg-surface text-text hover:bg-surface-raised"
            )}
          >
            {walletAsset(k)!.symbol}
          </a>
        ))}
      </nav>

      <section aria-label="Your address" className="flex flex-col items-center">
        {assets.isLoading || !asset ? (
          assets.error && !isLockedError(assets.error) ? (
            <p role="alert" className="text-sm text-danger">
              {assets.error instanceof ApiError ? assets.error.message : "Couldn't load your address. Try again."}
            </p>
          ) : (
            <>
              <Skeleton className="mt-2 h-60 w-60 rounded-[28px]" />
              <Skeleton className="mt-5 h-4 w-64" />
            </>
          )
        ) : (
          <>
            <div className="mt-2 rounded-[28px] bg-light p-[18px]">
              <QrCode value={asset.address} label={`QR code of your ${meta.name} address`} />
            </div>
            <p className="mt-5 text-center text-[13px] text-text-muted">
              Your {meta.symbol} address on <span>{network.name}</span>
            </p>
            <code className="mt-2 w-full break-all text-center font-mono text-[15px] font-semibold text-text">{asset.address}</code>
            <div className="mt-5 grid w-full grid-cols-2 gap-2.5">
              <Button size="lg" onClick={() => void copy()} className={canShare ? undefined : "col-span-2"}>
                {copied ? <Check className="h-5 w-5" aria-hidden="true" /> : <Copy className="h-5 w-5" aria-hidden="true" />}
                {copied ? "Copied" : "Copy address"}
              </Button>
              {canShare && (
                <Button size="lg" variant="secondary" onClick={() => void navigator.share({ text: asset.address }).catch(() => undefined)}>
                  <Share2 className="h-5 w-5" aria-hidden="true" /> Share
                </Button>
              )}
            </div>
            <a
              href={asset.explorerUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 inline-flex min-h-tap items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-accent-text hover:text-accent-hover"
            >
              View on {asset.explorerName} <ExternalLink className="h-4 w-4" aria-hidden="true" />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
            <span aria-live="polite" className="sr-only">
              {copied ? "Address copied" : ""}
            </span>
          </>
        )}
      </section>

      <Notice tone="warning" title={`Only send ${meta.name} on ${network.name.replace(" (test network)", "")}`}>
        Coins sent from {network.wrongNetworkExamples} can be lost. This is a test network address: never send real funds to it.
      </Notice>
      {/* Phase UI (banner clean-up): the full test-network explanation stays here, on the landing page and at the send review. */}
      <TestnetNotice />

      {assetKey === "USDC" && <p className="text-sm text-text-2">USDC uses the same address as ETH. It&apos;s Circle&apos;s test USDC on Sepolia.</p>}

      <section aria-labelledby="receive-faucets" className="flex flex-col">
        <SectionLabel id="receive-faucets" className="mt-2">
          Get free test {meta.symbol}
        </SectionLabel>
        <ul className="card-list">
          {meta.faucets.map((f) => (
            <li key={f.url}>
              <a href={f.url} target="_blank" rel="noopener noreferrer" className="flex min-h-[52px] items-center gap-2 py-3 text-sm font-semibold text-text">
                <span className="flex-1">{f.name}</span> <ExternalLink className="h-4 w-4 text-text-muted" aria-hidden="true" />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
