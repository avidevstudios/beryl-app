"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { SkeletonList } from "@/components/ui/skeleton";
import { Tabs } from "@/components/ui/tabs";
import { LockBadge } from "@/components/beryva/keys/parts";
import { ReviewList, ReviewRow } from "@/components/beryva/send/parts";
import { NairaModeBadges } from "@/components/beryva/naira/parts";
import { goToKeyPage, isLockedError, unlockPath, useAutoLock, useKeyStatus } from "@/hooks/beryva/use-keys";
import { newIdempotencyKey } from "@/hooks/beryva/use-send";
import { useCancelNairaOp, useDraftTrade, useNairaSummary, useTradeQuote } from "@/hooks/beryva/use-naira";
import { ApiError } from "@/lib/api-client";
import { formatNaira } from "@/lib/beryva/naira/money";
import { TRADE_COMING_LATER } from "@/lib/beryva/naira/config";
import type { NairaOpView, TradeQuoteView } from "@/types/beryva-naira";

/**
 * Phase I-7: buying and selling crypto with naira. A live quote (rate,
 * fee, what you get, refreshed while you type), then a firm quote with a
 * 60-second timer on the review. A buy is confirmed with the Beryva lock
 * on the naira key page; a sell goes to the send key page, where your
 * Beryva wallet sends the coins to Beryva's test treasury with the lock.
 * USDT is coming later (there's no USDT on Beryva's test networks).
 */
type Side = "buy" | "sell";
type Asset = "USDC" | "BTC";

export function TradeScreen({ initialSide, initialAsset }: { initialSide: Side; initialAsset: Asset }) {
  const status = useKeyStatus();
  const keyStatus = status.data?.status;
  useAutoLock(keyStatus?.unlock ?? null);
  const summary = useNairaSummary(Boolean(keyStatus?.unlocked));
  const s = summary.data?.summary;
  const [side, setSide] = useState<Side>(initialSide);
  const [asset, setAsset] = useState<Asset>(initialAsset);
  const [amount, setAmount] = useState("");
  const [debounced, setDebounced] = useState("");
  const [review, setReview] = useState<{ op: NairaOpView; quote: TradeQuoteView; sendId: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const draft = useDraftTrade();
  const cancel = useCancelNairaOp();
  const tier2 = (s?.kyc.tier ?? 0) >= 2;
  const live = useTradeQuote(tier2 && s?.tradeReady && debounced ? { side, asset, amount: debounced } : null);

  useEffect(() => {
    if (isLockedError(summary.error) || (keyStatus?.hasWallet && !keyStatus.unlocked)) window.location.replace(unlockPath("/wallet/naira/trade"));
  }, [summary.error, keyStatus]);
  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(amount.trim()), 500);
    return () => window.clearTimeout(t);
  }, [amount]);

  const reviewNow = (e?: FormEvent) => {
    e?.preventDefault();
    setError(null);
    if (!amount.trim()) return setError("Enter an amount.");
    draft.mutate(
      { idempotencyKey: newIdempotencyKey(), side, asset, amount: amount.trim() },
      { onSuccess: (r) => setReview(r), onError: (err) => setError(err instanceof ApiError ? err.message : "That didn't work. Try again.") }
    );
  };

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 py-6">
      <div className="flex flex-wrap items-center gap-2">
        <a href="/wallet/naira" className="inline-flex min-h-tap items-center gap-1.5 rounded text-sm font-medium text-text hover:underline">
          <ArrowLeft className="h-5 w-5" aria-hidden="true" /> Naira
        </a>
        <span className="flex-1" />
        {keyStatus?.hasWallet && <LockBadge locked={false} />}
      </div>
      <h1 className="font-display text-xl font-semibold text-text">{review ? `Review your ${review.quote.side}` : "Buy or sell crypto"}</h1>
      <NairaModeBadges modes={s?.modes} />
      <Notice tone="warning" title="Test coins, test naira">
        Coins bought here are test coins on test networks (Sepolia USDC, signet BTC), sent from BitKorra&apos;s test treasury. Prices use the real coins&apos; rates for
        display; nothing here has real money value.
      </Notice>

      {!s ? (
        summary.error && !isLockedError(summary.error) ? (
          <p role="alert" className="text-sm text-danger">
            {summary.error instanceof ApiError ? summary.error.message : "Couldn't load your naira account."}
          </p>
        ) : (
          <SkeletonList rows={3} label="Loading" />
        )
      ) : !s.tradeReady ? (
        <Notice title="Not set up on this server">Buying and selling crypto needs BitKorra&apos;s test treasury, which isn&apos;t set up here yet.</Notice>
      ) : !tier2 ? (
        <Card className="flex flex-col gap-2">
          <p className="text-sm text-text">Buying and selling crypto needs Tier 2: your BVN or NIN, and a selfie.</p>
          <a href="/wallet/naira/verify" className="self-start text-sm font-medium text-accent-text hover:underline">
            Verify your identity
          </a>
        </Card>
      ) : review ? (
        <TradeReview
          {...review}
          onAgain={() => {
            cancel.mutate(review.op.opId);
            setReview(null);
            reviewNow();
          }}
          onBack={() => {
            cancel.mutate(review.op.opId);
            setReview(null);
          }}
        />
      ) : (
        <form onSubmit={reviewNow} className="flex flex-col gap-3" noValidate>
          <Tabs
            label="Buy or sell"
            items={[
              { value: "buy", label: "Buy" },
              { value: "sell", label: "Sell" },
            ]}
            value={side}
            onChange={(v) => {
              setSide(v as Side);
              setAmount("");
            }}
          />
          <Tabs
            label="Coin"
            items={[
              { value: "USDC", label: "USDC" },
              { value: "BTC", label: "BTC" },
            ]}
            value={asset}
            onChange={(v) => setAsset(v as Asset)}
          />
          <p className="text-sm text-text-muted">{TRADE_COMING_LATER.join(", ")}: coming later.</p>
          <Field
            label={side === "buy" ? "You spend (₦)" : `You sell (${asset})`}
            hint={side === "buy" ? `Your naira balance is ${formatNaira(s.balance)}.` : `From your BitKorra wallet. Up to ${s.limits.trade ? formatNaira(s.limits.trade.perOrder) : "₦0"} worth at a time.`}
          >
            {(p) => <Input {...p} inputMode="decimal" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} />}
          </Field>
          {live.data ? (
            <QuoteRows quote={live.data.quote} />
          ) : live.error && debounced ? (
            <p role="alert" className="text-sm text-danger">
              {live.error instanceof ApiError ? live.error.message : "Couldn't get a quote."}
            </p>
          ) : null}
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <Button type="submit" size="lg" className="self-start" loading={draft.isPending} loadingText="Getting a firm quote…">
            Review
          </Button>
        </form>
      )}
    </div>
  );
}

function QuoteRows({ quote: q }: { quote: TradeQuoteView }) {
  return (
    <ReviewList>
      <ReviewRow label="Rate">{q.rateFormatted}</ReviewRow>
      <ReviewRow label="Fee">{q.feeFormatted}</ReviewRow>
      {q.side === "buy" ? (
        <>
          <ReviewRow label="You pay">{q.nairaFormatted}</ReviewRow>
          <ReviewRow label="You get" large>
            {q.cryptoFormatted} <span className="text-base text-text-muted">{q.asset}</span>
          </ReviewRow>
        </>
      ) : (
        <>
          <ReviewRow label="You send">
            {q.cryptoFormatted} {q.asset}
          </ReviewRow>
          <ReviewRow label="You get" large>
            {q.nairaFormatted}
          </ReviewRow>
        </>
      )}
      <ReviewRow label="Quoted by">{q.provider}</ReviewRow>
    </ReviewList>
  );
}

/** Seconds left until `iso`, ticking. */
export function useSecondsLeft(iso: string): number {
  const [left, setLeft] = useState(() => Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 1000)));
  useEffect(() => {
    const t = window.setInterval(() => setLeft(Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 1000))), 1000);
    return () => window.clearInterval(t);
  }, [iso]);
  return left;
}

function TradeReview({ op, quote, sendId, onAgain, onBack }: { op: NairaOpView; quote: TradeQuoteView; sendId: string | null; onAgain: () => void; onBack: () => void }) {
  const left = useSecondsLeft(quote.expiresAt);
  const expired = left === 0;
  return (
    <div className="flex flex-col gap-4">
      <QuoteRows quote={quote} />
      <p role="status" aria-live="polite" className={expired ? "text-sm font-medium text-danger" : "text-sm text-text"}>
        {expired ? "This quote expired. Get a new one to continue." : `This rate holds for ${left} ${left === 1 ? "second" : "seconds"}.`}
      </p>
      <Notice tone="warning" title="Check before you confirm">
        {quote.side === "buy"
          ? `The ${quote.asset} goes to your BitKorra wallet (${op.trade?.toAddress ?? ""}). Buys can't be reversed.`
          : `Your BitKorra wallet sends ${quote.cryptoFormatted} ${quote.asset} to BitKorra's test treasury. Naira is added once it confirms on the network.`}
      </Notice>
      <div className="flex flex-wrap gap-2">
        {expired ? (
          <Button size="lg" onClick={onAgain}>
            Get a new quote
          </Button>
        ) : (
          <Button size="lg" onClick={() => goToKeyPage(quote.side === "buy" ? `/wallet/keys/naira/${op.opId}` : `/wallet/keys/send/${sendId}`)}>
            {quote.side === "buy" ? "Confirm with BitKorra lock" : "Continue to send"}
          </Button>
        )}
        <Button size="lg" variant="ghost" onClick={onBack}>
          Change something
        </Button>
      </div>
    </div>
  );
}
