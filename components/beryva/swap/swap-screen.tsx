"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { ArrowDownUp, Check, Clock } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { TopBar } from "@/components/ui/top-bar";
import { MainTopBar } from "@/components/nav/main-top-bar";
import { CoinGlyph } from "@/components/beryva/coin-glyph";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { Skeleton, SkeletonList } from "@/components/ui/skeleton";
import { Tabs } from "@/components/ui/tabs";
import { NeverAskForKeys, TestnetBadge } from "@/components/beryva/testnet";
import { LockBadge } from "@/components/beryva/keys/parts";
import { ExplorerLink, IRREVERSIBLE, ReviewList, ReviewRow, TxStatusBadge } from "@/components/beryva/send/parts";
import { LinkedWalletConfirm } from "@/components/beryva/send/send-review";
import { isLockedError, unlockPath, useAutoLock, useKeyStatus, useWalletAssets } from "@/hooks/beryva/use-keys";
import { useLinkedWallets, useWalletBalances } from "@/hooks/beryva/use-beryva";
import { useCancelSend, newIdempotencyKey } from "@/hooks/beryva/use-send";
import { useCreateApproval, useCreateSwap, useDebounced, useSendStatus, useSwapQuote } from "@/hooks/beryva/use-swap";
import { ApiError } from "@/lib/api-client";
import { parseAssetAmount } from "@/lib/beryva/units";
import { PRICE_IMPACT, SLIPPAGE, otherSide, type SwapAsset } from "@/lib/beryva/swap-config";
import { TEST_COINS_NOTE } from "@/lib/beryva/price-config";
import { walletAsset } from "@/lib/beryva/networks";
import type { SendView, SwapQuoteView } from "@/types/beryva";

/**
 * Phase I-6: Beryva Swap, ETH and test USDC on Sepolia, through Beryva's
 * own pool. Pick the wallet (the Beryva wallet or a linked one), what to
 * swap and how much; a live quote shows what comes out, the minimum after
 * slippage (0.5% unless changed), the price impact, the pool fee and the
 * network fee. USDC needs its approval first: a separate, clearly labelled
 * step with its own lock check. Then the review, and the confirm key page
 * where the Beryva lock is checked for that exact transaction (a linked
 * wallet signs in the wallet itself).
 *
 * SOL and BTC swaps need bridges between networks: "Coming later".
 * Wallet area rules (DESIGN_SPEC.md section 9): solid surfaces, no glass,
 * one teal button, test network and lock badges.
 */
export interface SwapScreenProps {
  initialFrom: SwapAsset;
  /** The approval send to follow (back from its confirm page). */
  approvalId: string | null;
  deployed: { router: string; pair: string } | null;
  walletConnectProjectId: string | null;
}

const pct = (bps: number) => `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : bps % 10 === 0 ? 1 : 2)}%`;

export function SwapScreen(props: SwapScreenProps) {
  const status = useKeyStatus();
  const keyStatus = status.data?.status;
  const hasWallet = Boolean(keyStatus?.hasWallet);
  useAutoLock(keyStatus?.unlock ?? null);
  const assets = useWalletAssets(Boolean(keyStatus?.unlocked));
  const linked = useLinkedWallets();
  const approval = useSendStatus(props.approvalId);
  const here = `/wallet/swap${props.approvalId ? `?approval=${props.approvalId}` : ""}`;

  const locked = Boolean(keyStatus?.hasWallet && !keyStatus.unlocked) || isLockedError(assets.error) || isLockedError(approval.error);
  useEffect(() => {
    if (locked) window.location.replace(unlockPath(here));
  }, [locked, here]);

  const [review, setReview] = useState<SendView | null>(null);
  const cancel = useCancelSend();

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-[22px] pb-6 pt-7">
      {review ? (
        <TopBar size="sub" title="Review your swap" onBack={() => { cancel.mutate(review.sendId); setReview(null); }} backLabel="Back to Swap" />
      ) : (
        <div>
          <MainTopBar title="Swap" account bell />
          <p className="mt-1.5 text-[13px] text-text-muted">Trade one coin for another in a few taps.</p>
        </div>
      )}
      <p className="-mt-1 flex flex-wrap gap-2">
        <TestnetBadge />
        {hasWallet && <LockBadge locked={locked} />}
      </p>

      {!props.deployed ? (
        <Notice title="BitKorra Swap isn't set up yet">The swap contracts aren&apos;t deployed on this server, so nothing can be swapped yet.</Notice>
      ) : status.isLoading || !keyStatus || locked || (props.approvalId && approval.isLoading) ? (
        <SkeletonList rows={3} label="Loading your wallet" />
      ) : review ? (
        <SwapReview
          send={review}
          walletConnectProjectId={props.walletConnectProjectId}
          onBack={() => {
            cancel.mutate(review.sendId);
            setReview(null);
          }}
        />
      ) : (
        <SwapForm
          {...props}
          hasWallet={hasWallet}
          approval={approval.data?.send ?? null}
          linkedWallets={(linked.data?.wallets ?? []).map((w) => ({ id: w.walletId, label: w.nickname ?? `${w.address.slice(0, 6)}…${w.address.slice(-4)}`, address: w.address }))}
          beryvaBalances={assets.data?.assets ?? []}
          onReviewed={setReview}
        />
      )}

      <Card as="section" aria-labelledby="swap-later-title" className="flex flex-col gap-1">
        <h2 id="swap-later-title" className="flex items-center gap-2 text-[15px] font-bold text-text">
          <Clock className="h-4 w-4 text-text-muted" aria-hidden="true" /> SOL and BTC swaps: coming later
        </h2>
        <p className="text-sm text-text-muted">They live on other networks, so swapping them needs a bridge between networks, which BitKorra doesn&apos;t have yet.</p>
      </Card>
      <p className="text-sm text-text-muted">{TEST_COINS_NOTE} BitKorra Swap runs on Sepolia only.</p>
    </div>
  );
}

// ---------------------------------------------------------------------------

interface SwapFormProps extends SwapScreenProps {
  hasWallet: boolean;
  approval: SendView | null;
  linkedWallets: { id: string; label: string; address: string }[];
  beryvaBalances: { key: string; formatted: string | null; ok: boolean }[];
  onReviewed: (send: SendView) => void;
}

function SwapForm(props: SwapFormProps) {
  const id = useId();
  const fromApproval = props.approval?.kind === "approve" ? props.approval : null;
  const [from, setFrom] = useState<SwapAsset>(fromApproval ? "USDC" : props.initialFrom);
  const [amount, setAmount] = useState(fromApproval ? fromApproval.amountFormatted : "");
  const [slippageBps, setSlippageBps] = useState<number>(SLIPPAGE.defaultBps);
  const [customSlippage, setCustomSlippage] = useState("");
  const [walletId, setWalletId] = useState<string>(fromApproval?.linkedWalletId ?? (props.hasWallet ? "beryva" : (props.linkedWallets[0]?.id ?? "beryva")));
  const [error, setError] = useState<string | null>(null);
  const [approving, setApproving] = useState<SendView | null>(null);
  const [linkedStep, setLinkedStep] = useState<"idle" | "choose" | "waiting">("idle");
  const [watchApproval, setWatchApproval] = useState<string | null>(null);
  const to = otherSide(from);
  const linkedWalletId = walletId === "beryva" ? undefined : walletId;
  const linkedBalances = useWalletBalances(Boolean(linkedWalletId));

  const parsed = amount.trim() ? parseAssetAmount(amount.trim(), walletAsset(from)!.decimals) : null;
  const request = useMemo(
    () => (parsed?.ok ? { from, amount: amount.trim(), slippageBps, linkedWalletId } : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [from, amount, slippageBps, linkedWalletId, parsed?.ok]
  );
  const debounced = useDebounced(request);
  const quote = useSwapQuote(debounced);
  const q = quote.data?.quote ?? null;
  const createSwap = useCreateSwap();
  const createApproval = useCreateApproval();
  const followed = useSendStatus(watchApproval);
  const approvalState = fromApproval ?? followed.data?.send ?? null;

  // When an approval confirms, the quote is asked again (it then no longer needs one).
  useEffect(() => {
    if (approvalState?.status === "confirmed") void quote.refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [approvalState?.status]);

  const [idempotency, setIdempotency] = useState(newIdempotencyKey);
  useEffect(() => setIdempotency(newIdempotencyKey()), [from, amount, slippageBps, walletId]);

  const balance =
    walletId === "beryva"
      ? props.beryvaBalances.find((b) => b.key === from)
      : linkedBalances.data?.items.find((i) => i.walletId === walletId)?.balances.find((b) => b.key === from);
  const quoteError = quote.error instanceof ApiError ? quote.error.message : quote.error ? "Couldn't get a quote. Try again." : null;
  const amountError = parsed && !parsed.ok ? parsed.message : null;
  const pending = approvalState && (approvalState.status === "pending" || approvalState.status === "broadcasting");

  const startApproval = async () => {
    if (!q) return;
    setError(null);
    try {
      const res = await createApproval.mutateAsync({ idempotencyKey: newIdempotencyKey(), amount: amount.trim(), linkedWalletId });
      if (res.alreadyApproved || !res.send) {
        void quote.refetch();
        return;
      }
      if (res.send.source === "beryva") window.location.assign(`/wallet/keys/send/${res.send.sendId}`);
      else {
        setApproving(res.send);
        setLinkedStep("choose");
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't start the approval. Try again.");
    }
  };

  const reviewSwap = async () => {
    setError(null);
    try {
      const res = await createSwap.mutateAsync({ idempotencyKey: idempotency, from, amount: amount.trim(), slippageBps, linkedWalletId });
      props.onReviewed(res.send);
    } catch (err) {
      if (err instanceof ApiError && err.code === "price_moved") void quote.refetch();
      setError(err instanceof ApiError ? err.message : "Couldn't review this swap. Try again.");
    }
  };

  const walletChoices = [...(props.hasWallet ? [{ value: "beryva", label: "BitKorra wallet" }] : []), ...props.linkedWallets.map((w) => ({ value: w.id, label: w.label }))];

  return (
    <div className="flex flex-col gap-4">
      {walletChoices.length > 1 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] text-text-2">Swap from</span>
          <Tabs label="Swap from" items={walletChoices} value={walletId} onChange={setWalletId} />
          {linkedWalletId && <p className="text-xs text-text-muted">Your linked wallet shows the swap and signs it itself.</p>}
        </div>
      )}
      {walletChoices.length === 0 && (
        <Notice title="No wallet to swap from">
          Create your BitKorra wallet, or link a wallet, to swap. <a href="/wallet" className="font-medium text-accent-text hover:underline">Go to Wallet</a>
        </Notice>
      )}

      {/* Phase UI: the Swap design. "You pay" and "You get" cards with the round flip button between them. */}
      {/* The flip button sits in the gap between the cards, and each card keeps 30 px clear at that edge so no text runs under it. */}
      <div className="flex flex-col gap-2">
        <div className="rounded-xl border border-border bg-surface px-[18px] pb-[30px] pt-4">
          <div className="flex justify-between gap-2 text-xs text-text-muted">
            <label htmlFor={`${id}-amount`}>You pay</label>
            {balance?.formatted && (
              <span>
                Balance {balance.formatted} {from}
              </span>
            )}
          </div>
          <div className="mt-2.5 flex items-center justify-between gap-3">
            <input
              id={`${id}-amount`}
              aria-label={`Amount of ${from}`}
              inputMode="decimal"
              value={amount}
              placeholder="0"
              onChange={(e) => setAmount(e.target.value.replace(/,/g, "."))}
              aria-invalid={amountError ? true : undefined}
              aria-describedby={amountError ? `${id}-amount-error` : q ? `${id}-amount-hint` : undefined}
              autoComplete="off"
              className="h-11 min-w-0 flex-1 bg-transparent text-[30px] font-extrabold tabular-nums text-text placeholder:text-text-muted focus:outline-none"
            />
            <Tabs
              label="You swap"
              variant="pills"
              className="shrink-0 gap-1 rounded-full border border-line/[0.16] bg-bg p-1"
              items={[
                { value: "ETH", label: "ETH" },
                { value: "USDC", label: "USDC" },
              ]}
              value={from}
              onChange={(v) => setFrom(v as SwapAsset)}
            />
          </div>
          <p className="mt-1 text-xs text-text-muted">
            {walletAsset(from)!.name} for {walletAsset(to)!.name}
          </p>
        </div>
        <button
          type="button"
          aria-label={`Swap the other way: ${to} to ${from}`}
          onClick={() => setFrom(to)}
          className="relative z-[1] -my-[27px] flex h-[46px] w-[46px] items-center justify-center self-center rounded-full border-4 border-bg bg-accent text-on-accent hover:bg-accent-hover"
        >
          <ArrowDownUp className="h-5 w-5" aria-hidden="true" />
        </button>
        <div className="rounded-xl border border-border bg-surface px-[18px] pb-4 pt-[30px]">
          <div className="flex justify-between gap-2 text-xs text-text-muted">
            <span>You get</span>
          </div>
          <div className="mt-2.5 flex items-center justify-between gap-3">
            <span className="min-w-0 truncate text-[30px] font-extrabold tabular-nums text-accent" aria-hidden="true">
              {q ? q.quotedOutFormatted : "0"}
            </span>
            <span className="flex shrink-0 items-center gap-2 rounded-full border border-line/[0.16] bg-bg px-3 py-2 text-sm font-bold">
              <CoinGlyph symbol={to} size={22} />
              {to}
            </span>
          </div>
        </div>
      </div>
      {amountError ? (
        <p id={`${id}-amount-error`} role="alert" className="-mt-2 text-sm text-danger">
          {amountError}
        </p>
      ) : (
        q && (
          <p id={`${id}-amount-hint`} className="-mt-2 text-xs text-text-muted">
            Up to {q.limits.perSwap} {from} per swap and {q.limits.daily} a day. {q.limits.leftToday} {from} left today.
          </p>
        )
      )}

      <div className="flex flex-col gap-1.5">
        <span id={`${id}-slippage`} className="text-[13px] text-text-2">
          Slippage
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <Tabs
            label="Slippage"
            variant="segmented"
            size="sm"
            items={SLIPPAGE.choicesBps.map((b) => ({ value: String(b), label: pct(b) }))}
            value={customSlippage ? "custom" : String(slippageBps)}
            onChange={(v) => {
              setCustomSlippage("");
              setSlippageBps(Number(v));
            }}
          />
          <label className="flex items-center gap-1.5 text-sm text-text">
            <span>Other</span>
            <Input
              inputMode="decimal"
              value={customSlippage}
              placeholder="%"
              className="w-20 tabular-nums"
              aria-describedby={`${id}-slippage-hint`}
              onChange={(e) => {
                const v = e.target.value.replace(/,/g, ".");
                setCustomSlippage(v);
                const n = Math.round(Number(v) * 100);
                if (v && Number.isFinite(n) && n >= SLIPPAGE.minBps && n <= SLIPPAGE.maxBps) setSlippageBps(n);
              }}
            />
          </label>
        </div>
        <p id={`${id}-slippage-hint`} className="text-xs text-text-muted">
          If the price moves by more than this before your swap runs, it doesn&apos;t happen (only the network fee is paid). Between {pct(SLIPPAGE.minBps)} and{" "}
          {pct(SLIPPAGE.maxBps)}.
        </p>
      </div>

      <QuotePanel quote={q} loading={Boolean(request) && (quote.isLoading || debounced !== request)} error={quoteError} />

      {approvalState && approvalState.kind === "approve" && (
        <Card className="flex flex-col gap-2" aria-live="polite">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-text">USDC approval</span>
            <TxStatusBadge status={approvalState.status} />
          </div>
          <p className="text-sm text-text">
            {approvalState.status === "confirmed"
              ? `BitKorra Swap may now use ${approvalState.amountFormatted} USDC. Review your swap.`
              : approvalState.status === "failed"
                ? (approvalState.failure ?? "The approval didn't go through. Try again.")
                : "Waiting for the network to confirm the approval. This updates by itself."}
          </p>
          {approvalState.explorerUrl && <ExplorerLink href={approvalState.explorerUrl} name={approvalState.explorerName} />}
        </Card>
      )}

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}

      {approving && linkedStep !== "idle" ? (
        <LinkedWalletConfirm
          send={approving}
          walletConnectProjectId={props.walletConnectProjectId}
          busy={linkedStep === "waiting"}
          onBusy={(busy) => setLinkedStep(busy ? "waiting" : "choose")}
          onError={setError}
          onCancel={() => {
            setLinkedStep("idle");
            setApproving(null);
          }}
          onSent={(sent) => {
            setLinkedStep("idle");
            setApproving(null);
            setWatchApproval(sent.sendId);
          }}
        />
      ) : q?.needsApproval && !q.problem ? (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-text">
            Step 1 of 2: allow BitKorra Swap to use exactly {q.amountInFormatted} USDC from this wallet. It&apos;s a separate transaction with its own small network fee, and it
            moves nothing yet. Then you review the swap.
          </p>
          <Button size="lg" className="self-start" disabled={Boolean(pending)} loading={createApproval.isPending} loadingText="Getting it ready…" onClick={() => void startApproval()}>
            {pending ? "Approval pending…" : `Allow ${q.amountInFormatted} USDC`}
          </Button>
        </div>
      ) : (
        <Button
          size="lg"
          className="self-start"
          loading={createSwap.isPending}
          loadingText="Checking…"
          disabled={!q || Boolean(q.problem) || walletChoices.length === 0}
          onClick={() => void reviewSwap()}
        >
          Review swap
        </Button>
      )}
      {q?.problem && (
        <p role="alert" className="text-sm text-danger">
          {q.problem}
        </p>
      )}
    </div>
  );
}

function QuotePanel({ quote: q, loading, error }: { quote: SwapQuoteView | null; loading: boolean; error: string | null }) {
  if (error && !loading) {
    return (
      <p role="alert" className="text-sm text-danger">
        {error}
      </p>
    );
  }
  if (!q) {
    return loading ? <Skeleton className="h-40 w-full" /> : <p className="text-sm text-text-muted">Enter an amount to see a live quote from the pool.</p>;
  }
  return (
    <div className="flex flex-col gap-3" aria-live="polite" aria-busy={loading}>
      <ReviewList>
        <ReviewRow label="You get about" large>
          {q.quotedOutFormatted} <span className="text-base text-text-muted">{q.to}</span>
        </ReviewRow>
        <ReviewRow label="At least">
          {q.minOutFormatted} {q.to} <span className="text-text-muted">(with {pct(q.slippageBps)} slippage)</span>
        </ReviewRow>
        <ReviewRow label="Pool price">{q.rate}</ReviewRow>
        <ReviewRow label="Price impact">{pct(q.priceImpactBps)}</ReviewRow>
        <ReviewRow label="Pool fee">0.3%, {q.poolFeeFormatted}, kept by the pool</ReviewRow>
        <ReviewRow label="Network fee">
          About {q.networkFee.estimatedFormatted} ETH, up to {q.networkFee.maxFormatted} ETH
          {q.needsApproval && <span className="block text-xs text-text-muted">Includes the USDC approval step.</span>}
        </ReviewRow>
      </ReviewList>
      {(q.impact === "warn" || q.impact === "high") && (
        <Notice tone="warning" title={q.impact === "high" ? "Large price impact" : "Price impact"}>
          This swap moves the pool&apos;s price by {pct(q.priceImpactBps)}, so you get less per {q.from} than the pool price.{" "}
          {q.impact === "high" ? "The test pool is small: a smaller amount gets a better price." : ""} Swaps above {pct(PRICE_IMPACT.maxBps)} aren&apos;t allowed.
        </Notice>
      )}
      <p className="text-xs text-text-muted">The quote refreshes every 15 seconds. Pool: {q.pool.reserveInFormatted} {q.from} and {q.pool.reserveOutFormatted} {q.to}.</p>
    </div>
  );
}

// ---------------------------------------------------------------------------

function SwapReview({ send, walletConnectProjectId, onBack }: { send: SendView; walletConnectProjectId: string | null; onBack: () => void }) {
  const [step, setStep] = useState<"idle" | "choose" | "waiting">("idle");
  const [error, setError] = useState<string | null>(null);
  const s = send.swap!;
  return (
    <div className="flex flex-col gap-4">
      <ReviewList>
        <ReviewRow label="You swap" large>
          {s.amountInFormatted} <span className="text-base text-text-muted">{s.from}</span>
        </ReviewRow>
        <ReviewRow label="You get about">
          {s.quotedOutFormatted} {s.to}
        </ReviewRow>
        <ReviewRow label="At least">
          <span className="font-medium">
            {s.minOutFormatted} {s.to}
          </span>
          <span className="block text-xs text-text-muted">If the pool can&apos;t pay this much when it runs, the swap doesn&apos;t happen and only the network fee is paid.</span>
        </ReviewRow>
        <ReviewRow label="Slippage">{pct(s.slippageBps)}</ReviewRow>
        <ReviewRow label="Price impact">{pct(s.priceImpactBps)}</ReviewRow>
        <ReviewRow label="Network">{send.network}</ReviewRow>
        <ReviewRow label="Network fee">
          Up to {send.fee.maxFormatted} ETH
          {send.fee.estimated !== send.fee.max && <span className="block text-xs text-text-muted">Most likely about {send.fee.estimatedFormatted} ETH</span>}
        </ReviewRow>
        <ReviewRow label="From">{send.source === "linked" ? "Your linked wallet" : "Your BitKorra wallet"}, which also receives the {s.to}</ReviewRow>
        <ReviewRow label="BitKorra Swap">
          <code className="break-all font-mono text-sm">{send.to}</code>
        </ReviewRow>
      </ReviewList>
      <Notice tone="warning" title="Check before you confirm">
        Swaps can&apos;t be reversed. This is a test network: nothing here has real money value.
      </Notice>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {send.source === "beryva" ? (
        <div className="flex flex-wrap gap-2">
          <a href={`/wallet/keys/send/${send.sendId}`} className={buttonVariants({ size: "lg", className: "w-full" })}>
            Confirm and swap
          </a>
          <Button size="lg" variant="secondary" onClick={onBack}>
            Back
          </Button>
        </div>
      ) : step === "idle" ? (
        <div className="flex flex-wrap gap-2">
          <Button size="lg" onClick={() => setStep("choose")}>
            Confirm in your wallet
          </Button>
          <Button size="lg" variant="secondary" onClick={onBack}>
            Back
          </Button>
        </div>
      ) : (
        <LinkedWalletConfirm
          send={send}
          walletConnectProjectId={walletConnectProjectId}
          busy={step === "waiting"}
          onBusy={(busy) => setStep(busy ? "waiting" : "choose")}
          onError={setError}
          onCancel={() => setStep("idle")}
        />
      )}
      <p className="flex items-center gap-2 text-sm text-text-muted">
        <Check className="h-4 w-4" aria-hidden="true" /> {IRREVERSIBLE.replace(" Check the address.", "")} The review lasts 15 minutes.
      </p>
      <NeverAskForKeys />
    </div>
  );
}
