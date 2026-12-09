"use client";

import { useState } from "react";
import { Droplet, ExternalLink, Link2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { IconTile, SectionTitle } from "@/components/ui/top-bar";
import { LogoTile } from "@/components/brand/logo";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { AccountMenu } from "@/components/nav/account-menu";
import { SkeletonList } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { NeverAskForKeys, TestnetBadge } from "@/components/beryva/testnet";
import { DemoPill } from "@/components/demo/demo-banner";
import { WalletCard } from "@/components/beryva/wallet-card";
import { LinkWalletSheet } from "@/components/beryva/link-wallet-sheet";
import { useLinkedWallets, useWalletBalances } from "@/hooks/beryva/use-beryva";
import { useAutoLock, useWalletAssets } from "@/hooks/beryva/use-keys";
import { CreateWalletCard, InAppWallet, WalletShortcuts } from "@/components/beryva/in-app-wallet";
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
 *
 * Phase UI: the Main design (docs/design/new-ui/bitkorra/Main.html). From
 * 1024 px the activity, linked wallets and faucets sit in a pane beside it.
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
  const refreshButton = (
    <IconButton
      size="sm"
      label={refreshing ? "Refreshing balances" : "Refresh balances"}
      icon={<RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin motion-reduce:animate-none")} aria-hidden="true" />}
      onClick={refresh}
      disabled={refreshing}
    />
  );

  return (
    <div className="mx-auto w-full max-w-2xl px-[22px] pb-6 pt-7 lg:max-w-6xl lg:px-8">
      {/* Pull to refresh (touch). */}
      <div aria-hidden="true" className="flex justify-center overflow-hidden transition-[height] duration-fast motion-reduce:transition-none" style={{ height: pull }}>
        <RefreshCw className={cn("h-5 w-5 self-end text-text-muted", pull >= PULL_THRESHOLD && "text-accent-text")} style={{ transform: `rotate(${pull * 4}deg)` }} />
      </div>

      {/* From 1024 px the side menu carries the logo, so the page shows its title instead (one logo on screen). */}
      <header className="flex items-center justify-between gap-3">
        <h1 className="flex items-center gap-2.5">
          <span className="sr-only">BitKorra wallet</span>
          <span aria-hidden="true" className="contents lg:hidden">
            <LogoTile size={38} />
            <span className="text-xl font-bold tracking-[-0.3px] text-text">
              bitkorra<span className="text-accent">.</span>
            </span>
          </span>
          <span aria-hidden="true" className="hidden text-title-lg text-text lg:inline">
            Wallet
          </span>
        </h1>
        <div className="flex items-center gap-2.5">
          <div className="lg:hidden">
            <NotificationBell variant="icon" />
          </div>
          {/* Phase UI: the demo pill right next to the avatar. */}
          <DemoPill className="lg:hidden" />
          <div className="lg:hidden">
            <AccountMenu variant="icon" />
          </div>
        </div>
      </header>
      <p className="mt-3 flex flex-wrap gap-2">
        <TestnetBadge />
        {hasWallet && <LockBadge locked={false} />}
      </p>

      <div className="lg:mt-2 lg:grid lg:grid-cols-[minmax(0,1fr)_400px] lg:items-start lg:gap-10">
        <div className="flex flex-col">

          {hasWallet ? (
            <div className="mt-5">
              <PortfolioCard
                assets={assets.data?.assets ?? []}
                prices={prices.data?.prices}
                pricesError={prices.error}
                loading={prices.isLoading || assets.isLoading}
                currency={currency}
                onCurrency={setCurrency}
                action={refreshButton}
              />
            </div>
          ) : (
            <div className="mt-3 flex justify-end">{refreshButton}</div>
          )}

          {hasWallet && (
            <div className="mt-5">
              <WalletShortcuts />
            </div>
          )}

          {/* Phase I-7. Phase DEMO: not for demo accounts. */}
          {showNairaCard(keyStatus) && (
            <div className="mt-[18px]">
              <NairaCard enabled />
            </div>
          )}

          {hasWallet ? (
            <InAppWallet assets={assets} prices={prices.data?.prices} currency={currency} demo={Boolean(keyStatus.unlock?.demo)} />
          ) : isDemo ? (
            // Phase DEMO: every pool wallet was in use when this demo account was made.
            <Notice title="No demo wallet free right now" className="mt-5">
              Every demo wallet was in use when this account was made. Chats and posts work. Start a new demo in a few minutes to get a wallet.
            </Notice>
          ) : (
            <div className="mt-5">
              <CreateWalletCard startOverReady={Boolean(keyStatus.startOver?.ready)} />
            </div>
          )}
        </div>

        {/* From 1024 px: activity, linked wallets and faucets in the pane beside the coins. */}
        <div className="flex flex-col">
          {/* Phase I-5 */}
          {(hasWallet || list.length > 0) && <LatestActivity enabled={!hasWallet || keyStatus.unlocked} />}

          <section aria-labelledby="linked-wallets-title" className="flex flex-col">
            <SectionTitle
              id="linked-wallets-title"
              action={
                <span className="text-[13px] text-text-muted">
                  {list.length} of {MAX_LINKED_WALLETS}
                </span>
              }
            >
              Linked wallets
            </SectionTitle>
            {full && <p className="mb-2 text-sm text-text-muted">You&apos;ve linked {MAX_LINKED_WALLETS} wallets, the most allowed. Unlink one to add another.</p>}
            {balancesError && (
              <p role="alert" className="mb-2 text-sm text-danger">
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
              <div className="flex items-center gap-3 rounded-xl border border-border bg-surface p-4">
                <IconTile round size={40}>
                  <Link2 aria-hidden="true" />
                </IconTile>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-text">No wallets linked yet</p>
                  <p className="text-xs leading-[1.45] text-text-2">
                    Link an Ethereum wallet you already use, like MetaMask. You sign a message to prove it&apos;s yours. Nothing is sent.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setLinking(true)}
                  className="h-11 shrink-0 rounded-full border border-accent/45 bg-surface px-3.5 text-[13px] font-bold text-accent hover:bg-accent/8"
                >
                  Link<span className="sr-only"> a wallet</span>
                </button>
              </div>
            ) : (
              <>
                <ul className="flex flex-col gap-3">
                  {list.map((w) => (
                    <li key={w.walletId}>
                      <WalletCard wallet={w} balances={balances.data?.items.find((b) => b.walletId === w.walletId)} loadingBalances={balances.isLoading} />
                    </li>
                  ))}
                </ul>
                <Button variant="secondary" className="mt-3 self-start" onClick={() => setLinking(true)} disabled={full}>
                  <Link2 className="h-4 w-4" aria-hidden="true" /> Link a wallet
                </Button>
              </>
            )}
          </section>

          <section aria-labelledby="faucets-title" className="flex flex-col">
            <SectionTitle id="faucets-title">Get free test coins</SectionTitle>
            <p className="mb-2.5 text-xs text-text-muted">Faucets give out test coins for free, to try things out. They have no value.</p>
            <ul className="card-list">
              {WALLET_ASSETS.flatMap((a) => a.faucets.map((f) => ({ ...f, asset: a.name }))).map((f) => (
                <li key={f.url}>
                  <a href={f.url} target="_blank" rel="noopener noreferrer" className="flex min-h-[58px] items-center gap-3 py-3 text-text">
                    <IconTile round size={34}>
                      <Droplet aria-hidden="true" />
                    </IconTile>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold">{f.name}</span>
                      <span className="block text-xs text-text-muted">{f.asset}</span>
                    </span>
                    <ExternalLink className="h-4 w-4 shrink-0 text-text-muted" aria-hidden="true" />
                    <span className="sr-only">(opens in a new tab)</span>
                  </a>
                </li>
              ))}
            </ul>
          </section>

          <NeverAskForKeys className="mx-1 mt-[18px]" />
          <p className="mx-1 mt-2 text-xs leading-relaxed text-text-muted">
            Linked wallets stay yours. BitKorra only keeps their public address and can&apos;t move anything from them. Your BitKorra wallet&apos;s keys are made and kept on
            your devices: BitKorra can&apos;t open it, and can never recover a lost recovery phrase.
          </p>
        </div>
      </div>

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
