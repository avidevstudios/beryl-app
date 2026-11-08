"use client";

import { useState } from "react";
import { ExternalLink, Link2, RefreshCw, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { EmptyState } from "@/components/ui/empty-state";
import { SkeletonList } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { NeverAskForKeys, TestnetBadge, TestnetNotice } from "@/components/beryva/testnet";
import { WalletCard } from "@/components/beryva/wallet-card";
import { LinkWalletSheet } from "@/components/beryva/link-wallet-sheet";
import { useLinkedWallets, useWalletBalances } from "@/hooks/beryva/use-beryva";
import { useAutoLock, useWalletAssets } from "@/hooks/beryva/use-keys";
import { CreateWalletCard, InAppWallet } from "@/components/beryva/in-app-wallet";
import { PortfolioCard } from "@/components/beryva/prices/portfolio";
import { useCurrency, usePrices } from "@/hooks/beryva/use-prices";
import { LatestActivity } from "@/components/beryva/send/latest-activity";
import { NairaCard, showNairaCard } from "@/components/beryva/naira/naira-card";
import { LockBadge } from "@/components/beryva/keys/parts";
import { WALLET_ASSETS } from "@/lib/beryva/networks";
import type { KeyStatusView } from "@/types/beryva";
import { PULL_THRESHOLD, usePullToRefresh } from "@/hooks/beryva/use-pull-to-refresh";
import { ApiError } from "@/lib/api-client";
import { MAX_LINKED_WALLETS } from "@/lib/beryva/limits";
import { cn } from "@/lib/utils";
import { Notice } from "@/components/ui/notice";

/**
 * Phase I-3: the Beryva wallet screen. Linked outside wallets with their
 * Sepolia ETH and test USDC balances (read on the server), pull to refresh,
 * explorer links, and linking another wallet (up to 5).
 *
 * Phase I-4: the in-app wallet comes first (or the card to create it),
 * with ETH, USDC, SOL and BTC on their test networks, the lock badge and
 * auto-lock.
 *
 * Phase I-5: sending (each asset's Send, and Send from a linked wallet's
 * menu), history and the latest activity.
 *
 * Phase I-6: the portfolio value (NGN or USD) with its 24-hour change,
 * each asset's value, and Swap.
 *
 * Phase I-7: the naira balance next to the portfolio (it opens /wallet/naira).
 */
export function WalletHome({ walletConnectProjectId, keyStatus }: { walletConnectProjectId: string | null; keyStatus: KeyStatusView }) {
  const hasWallet = keyStatus.hasWallet;
  // Phase DEMO: a demo account without a pool wallet sees why, not "Create wallet" (it has no key pages).
  const isDemo = Boolean(keyStatus.demo);
  const assets = useWalletAssets(hasWallet && keyStatus.unlocked);
  const prices = usePrices(hasWallet && keyStatus.unlocked);
  const [currency, setCurrency] = useCurrency();
  useAutoLock(hasWallet ? keyStatus.unlock : null);
  const wallets = useLinkedWallets();
  const list = wallets.data?.wallets ?? [];
  const balances = useWalletBalances(list.length > 0);
  const [linking, setLinking] = useState(false);
  const { toast } = useToast();
  const full = list.length >= MAX_LINKED_WALLETS;

  const refresh = () => {
    void wallets.refetch();
    if (list.length > 0) void balances.refetch();
    if (hasWallet) {
      void assets.refetch();
      void prices.refetch();
    }
  };
  const pull = usePullToRefresh(refresh, !linking);
  const refreshing = balances.isFetching || wallets.isFetching || assets.isFetching;
  const balancesError = balances.error ? (balances.error instanceof ApiError ? balances.error.message : "Couldn't load balances. Try again.") : null;

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 py-6">
      {/* Pull to refresh (touch). */}
      <div aria-hidden="true" className="flex justify-center overflow-hidden transition-[height] duration-fast motion-reduce:transition-none" style={{ height: pull }}>
        <RefreshCw className={cn("h-5 w-5 self-end text-text-muted", pull >= PULL_THRESHOLD && "text-accent-text")} style={{ transform: `rotate(${pull * 4}deg)` }} />
      </div>

      <header className="flex flex-wrap items-center gap-3">
        <h1 className="font-display text-xl font-semibold text-text">BitKorra wallet</h1>
        <TestnetBadge />
        {hasWallet && <LockBadge locked={false} />}
        <span className="flex-1" />
        <IconButton
          label={refreshing ? "Refreshing balances" : "Refresh balances"}
          icon={<RefreshCw className={cn("h-5 w-5", refreshing && "animate-spin motion-reduce:animate-none")} aria-hidden="true" />}
          onClick={refresh}
          disabled={refreshing}
        />
      </header>

      <TestnetNotice />

      {hasWallet && (
        <PortfolioCard
          assets={assets.data?.assets ?? []}
          prices={prices.data?.prices}
          pricesError={prices.error}
          loading={prices.isLoading || assets.isLoading}
          currency={currency}
          onCurrency={setCurrency}
        />
      )}

      {/* Phase I-7. Phase DEMO: not for demo accounts. */}
      {showNairaCard(keyStatus) && <NairaCard enabled />}

      {hasWallet ? (
        <InAppWallet assets={assets} prices={prices.data?.prices} currency={currency} demo={Boolean(keyStatus.unlock?.demo)} />
      ) : isDemo ? (
        // Phase DEMO: every pool wallet was in use when this demo account was made.
        <Notice title="No demo wallet free right now">
          Every demo wallet was in use when this account was made. Chats and posts work. Start a new demo in a few minutes to get a wallet.
        </Notice>
      ) : (
        <CreateWalletCard startOverReady={Boolean(keyStatus.startOver?.ready)} />
      )}

      {/* Phase I-5 */}
      {(hasWallet || list.length > 0) && <LatestActivity enabled={!hasWallet || keyStatus.unlocked} />}

      <section aria-labelledby="linked-wallets-title" className="flex flex-col gap-3">
        <div className="flex items-center gap-3">
          <h2 id="linked-wallets-title" className="font-medium text-text">
            Linked wallets
          </h2>
          <span className="text-sm text-text-muted">
            {list.length} of {MAX_LINKED_WALLETS}
          </span>
          <span className="flex-1" />
          {list.length > 0 && (
            <Button size="sm" variant="secondary" onClick={() => setLinking(true)} disabled={full}>
              <Link2 className="h-4 w-4" aria-hidden="true" /> Link a wallet
            </Button>
          )}
        </div>
        {full && <p className="text-sm text-text-muted">You&apos;ve linked {MAX_LINKED_WALLETS} wallets, the most allowed. Unlink one to add another.</p>}
        {balancesError && (
          <p role="alert" className="text-sm text-danger">
            {balancesError}
          </p>
        )}

        {wallets.isLoading ? (
          <SkeletonList rows={2} label="Loading your wallets" />
        ) : wallets.isError ? (
          <div role="alert" className="flex flex-col items-start gap-2 text-sm text-danger">
            Couldn&apos;t load your wallets.
            <Button size="sm" variant="secondary" onClick={() => void wallets.refetch()}>
              Try again
            </Button>
          </div>
        ) : list.length === 0 ? (
          <EmptyState
            icon={<Wallet aria-hidden="true" />}
            title="No wallets linked yet"
            description="Link an Ethereum wallet you already use, such as MetaMask or a phone wallet. You'll sign a message to prove it's yours. Nothing is sent."
            action={
              <Button variant="secondary" onClick={() => setLinking(true)}>
                <Link2 className="h-5 w-5" aria-hidden="true" /> Link a wallet
              </Button>
            }
          />
        ) : (
          <ul className="flex flex-col gap-3">
            {list.map((w) => (
              <li key={w.walletId}>
                <WalletCard wallet={w} balances={balances.data?.items.find((b) => b.walletId === w.walletId)} loadingBalances={balances.isLoading} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="faucets-title" className="flex flex-col gap-2">
        <h2 id="faucets-title" className="font-medium text-text">
          Get free test coins
        </h2>
        <p className="text-sm text-text-muted">Faucets give out test coins for free, to try things out. They have no value.</p>
        <ul className="flex flex-col gap-1">
          {WALLET_ASSETS.flatMap((a) => a.faucets.map((f) => ({ ...f, asset: a.name }))).map((f) => (
            <li key={f.url}>
              <a
                href={f.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-tap items-center gap-1.5 text-sm font-medium text-accent-text hover:underline"
              >
                {f.name} ({f.asset}) <ExternalLink className="h-4 w-4" aria-hidden="true" />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
            </li>
          ))}
        </ul>
      </section>

      <NeverAskForKeys />
      <p className="text-sm text-text-muted">
        Linked wallets stay yours. BitKorra only keeps their public address and can&apos;t move anything from them. Your BitKorra wallet&apos;s keys are made and kept on your
        devices: BitKorra can&apos;t open it, and can never recover a lost recovery phrase.
      </p>

      {linking && (
        <LinkWalletSheet
          walletConnectProjectId={walletConnectProjectId}
          onClose={() => setLinking(false)}
          onLinked={(wallet, alreadyLinked) => {
            setLinking(false);
            toast({ title: alreadyLinked ? "That wallet was already linked" : "Wallet linked", description: wallet.shortAddress, tone: "success" });
          }}
        />
      )}
    </div>
  );
}
