"use client";

import { Button } from "@/components/ui/button";
import { SkeletonList } from "@/components/ui/skeleton";
import { OpenBeryva } from "@/components/beryva/open-beryva";
import { WalletHome } from "@/components/beryva/wallet-home";
import { useBeryvaAccount } from "@/hooks/beryva/use-beryva";

/** Phase I-3: the Wallet tab. First visit: the open step; after that, the wallet screen. */
export function BeryvaWallet({ walletConnectProjectId }: { walletConnectProjectId: string | null }) {
  const account = useBeryvaAccount();
  if (account.isLoading) return <SkeletonList rows={3} label="Loading Beryva" />;
  if (account.isError || !account.data) {
    return (
      <div role="alert" className="mx-auto flex max-w-lg flex-col items-start gap-2 px-4 py-6 text-sm text-danger">
        Couldn&apos;t load Beryva.
        <Button size="sm" variant="secondary" onClick={() => void account.refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  const { opened, noticeOutdated } = account.data.account;
  if (!opened) return <OpenBeryva again={noticeOutdated} />;
  return <WalletHome walletConnectProjectId={walletConnectProjectId} />;
}
