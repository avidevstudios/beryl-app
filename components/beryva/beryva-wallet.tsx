"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { SkeletonList } from "@/components/ui/skeleton";
import { OpenBeryva } from "@/components/beryva/open-beryva";
import { WalletHome } from "@/components/beryva/wallet-home";
import { LockBadge } from "@/components/beryva/keys/parts";
import { useBeryvaAccount } from "@/hooks/beryva/use-beryva";
import { unlockPath, useKeyStatus } from "@/hooks/beryva/use-keys";

/**
 * The Wallet tab. Phase I-3: first visit shows the open step, then the
 * wallet screen. Phase I-4: with an in-app wallet, the screen needs the
 * Beryva lock; while locked it goes to the lock screen (a full page load,
 * since key pages run under their own stricter CSP).
 */
export function BeryvaWallet({ walletConnectProjectId }: { walletConnectProjectId: string | null }) {
  const account = useBeryvaAccount();
  const opened = Boolean(account.data?.account.opened);
  const keys = useKeyStatus(opened);
  const status = keys.data?.status;
  const locked = Boolean(status?.hasWallet && !status.unlocked);

  useEffect(() => {
    if (locked) window.location.replace(unlockPath("/wallet"));
  }, [locked]);

  if (account.isLoading || (opened && keys.isLoading)) return <SkeletonList rows={3} label="Loading BitKorra" />;
  if (account.isError || !account.data || keys.isError) {
    return (
      <div role="alert" className="mx-auto flex max-w-lg flex-col items-start gap-2 px-4 py-6 text-sm text-danger">
        Couldn&apos;t load BitKorra.
        <Button size="sm" variant="secondary" onClick={() => void (account.isError ? account.refetch() : keys.refetch())}>
          Try again
        </Button>
      </div>
    );
  }
  const { opened: isOpen, noticeOutdated } = account.data.account;
  if (!isOpen) return <OpenBeryva again={noticeOutdated} />;
  if (!status) return <SkeletonList rows={3} label="Loading BitKorra" />;
  if (locked) {
    return (
      <div className="mx-auto flex max-w-lg flex-col items-start gap-3 px-4 py-6">
        <LockBadge locked />
        <p className="text-sm text-text">BitKorra is locked. Opening the lock screen…</p>
        <a href={unlockPath("/wallet")} className="text-sm font-medium text-accent-text hover:underline">
          Unlock BitKorra
        </a>
      </div>
    );
  }
  return <WalletHome walletConnectProjectId={walletConnectProjectId} keyStatus={status} />;
}
