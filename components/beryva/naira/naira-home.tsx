"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowLeftRight, BadgeCheck, Download, RefreshCw, Send, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { SkeletonList } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { LockBadge } from "@/components/beryva/keys/parts";
import { CopyableCode } from "@/components/beryva/send/parts";
import { NairaModeBadges, NairaSandboxNotice } from "@/components/beryva/naira/parts";
import { NairaRow } from "@/components/beryva/naira/naira-row";
import { isLockedError, unlockPath, useAutoLock, useKeyStatus } from "@/hooks/beryva/use-keys";
import { useCheckDeposits, useNairaSummary, useOpenNairaAccount, useSimulateDeposit } from "@/hooks/beryva/use-naira";
import { ApiError } from "@/lib/api-client";
import { formatNaira } from "@/lib/beryva/naira/money";
import { cn } from "@/lib/utils";
import type { NairaOpView, NairaSummaryView } from "@/types/beryva-naira";

/**
 * Phase I-7: the naira home (/wallet/naira): the balance, your own account
 * number (bank, number, name, with Copy and Share), your tier and what's
 * left of today's limit, deposits, the latest naira activity and
 * statements. Every naira screen says it's a sandbox or simulated.
 *
 * Wallet area rules (DESIGN_SPEC.md section 9): solid surfaces, no glass,
 * limits shown before anyone hits them.
 */
export function NairaHome() {
  const status = useKeyStatus();
  const keyStatus = status.data?.status;
  useAutoLock(keyStatus?.unlock ?? null);
  const summary = useNairaSummary(Boolean(keyStatus?.unlocked));
  const s = summary.data?.summary;

  useEffect(() => {
    if (isLockedError(summary.error) || (keyStatus?.hasWallet && !keyStatus.unlocked)) window.location.replace(unlockPath("/wallet/naira"));
  }, [summary.error, keyStatus]);

  const noWallet = keyStatus && !keyStatus.hasWallet;
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 py-6">
      <div className="flex flex-wrap items-center gap-2">
        <a href="/wallet" className="inline-flex min-h-tap items-center gap-1.5 rounded text-sm font-medium text-text hover:underline">
          <ArrowLeft className="h-5 w-5" aria-hidden="true" /> Wallet
        </a>
        <span className="flex-1" />
        {keyStatus?.hasWallet && <LockBadge locked={false} />}
      </div>
      <h1 className="font-display text-xl font-semibold text-text">Naira</h1>
      <NairaModeBadges modes={s?.modes} />
      <NairaSandboxNotice />

      {noWallet ? (
        <Card className="flex flex-col gap-3">
          <p className="text-sm text-text">Naira uses your BitKorra wallet&apos;s lock to confirm every transfer. Create your BitKorra wallet first.</p>
          <a href="/wallet" className="inline-flex h-11 items-center self-start rounded bg-accent px-4 text-sm font-medium text-on-accent hover:bg-accent-hover">
            Go to your wallet
          </a>
        </Card>
      ) : summary.isLoading || !s ? (
        summary.error && !isLockedError(summary.error) ? (
          <p role="alert" className="text-sm text-danger">
            {summary.error instanceof ApiError ? summary.error.message : "Couldn't load your naira account."}
          </p>
        ) : (
          <SkeletonList rows={3} label="Loading your naira account" />
        )
      ) : (
        <>
          <BalanceCard summary={s} />
          <AccountCard summary={s} />
          <RecentNaira items={s.recent} />
          <StatementCard />
        </>
      )}
    </div>
  );
}

function BalanceCard({ summary: s }: { summary: NairaSummaryView }) {
  const tier = s.kyc.tier;
  const left = Math.max(0, s.limits.dailyOut - s.usedToday.out);
  return (
    <Card className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <span className="text-sm text-text-muted">Naira balance</span>
        <span className="font-display text-3xl font-semibold tabular-nums text-text">{formatNaira(s.balance)}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        <a
          href="/wallet/naira/send"
          aria-disabled={!s.account || s.balance === 0}
          className={cn("inline-flex h-11 items-center gap-2 rounded bg-accent px-4 text-sm font-medium text-on-accent hover:bg-accent-hover", (!s.account || s.balance === 0) && "pointer-events-none opacity-50")}
        >
          <Send className="h-5 w-5" aria-hidden="true" /> Send naira
        </a>
        <a href="/wallet/naira/trade" className="inline-flex h-11 items-center gap-2 rounded border-hairline border-border-control px-4 text-sm font-medium text-text hover:bg-surface-raised">
          <ArrowLeftRight className="h-5 w-5" aria-hidden="true" /> Buy or sell crypto
        </a>
      </div>
      <div className="flex flex-col gap-1 border-t-hairline border-border pt-3 text-sm">
        <span className="flex items-center gap-2 font-medium text-text">
          <BadgeCheck className="h-4 w-4" aria-hidden="true" /> Tier {tier}
          <a href="/wallet/naira/verify" className="font-medium text-accent-text hover:underline">
            {tier < 3 ? "Verify more" : "See your tiers"}
          </a>
        </span>
        {tier === 0 ? (
          <span className="text-text-muted">Verify your phone number to use naira.</span>
        ) : (
          <span className="text-text-muted">
            Up to {formatNaira(s.limits.perTransfer)} at a time and {formatNaira(s.limits.dailyOut)} a day. {formatNaira(left)} left today.
            {s.limits.trade ? ` Buy and sell up to ${formatNaira(s.limits.trade.daily)} a day.` : " Buying and selling crypto needs Tier 2."}
          </span>
        )}
      </div>
    </Card>
  );
}

function AccountCard({ summary: s }: { summary: NairaSummaryView }) {
  const open = useOpenNairaAccount();
  const check = useCheckDeposits();
  const { toast } = useToast();
  const a = s.account;

  if (!a) {
    return (
      <Card className="flex flex-col gap-3">
        <h2 className="font-medium text-text">Your naira account number</h2>
        {s.kyc.tier < 1 ? (
          <>
            <p className="text-sm text-text">Verify your phone number first (Tier 1). Then you get your own account number that any Nigerian bank can send to.</p>
            <a href="/settings" className="self-start text-sm font-medium text-accent-text hover:underline">
              Verify your phone in Settings
            </a>
          </>
        ) : (
          <>
            <p className="text-sm text-text">Get your own account number. Money sent to it from any Nigerian bank lands in your naira balance.</p>
            {open.error && (
              <p role="alert" className="text-sm text-danger">
                {open.error instanceof ApiError ? open.error.message : "Couldn't make your account number. Try again."}
              </p>
            )}
            <Button className="self-start" onClick={() => open.mutate()} loading={open.isPending} loadingText="Making it…">
              Get my account number
            </Button>
          </>
        )}
      </Card>
    );
  }

  const shareText = `Send naira to my BitKorra account (${s.modes.accounts.mode === "sandbox" ? "sandbox, test money only" : "simulated, test money only"}):\nBank: ${a.bankName}\nAccount number: ${a.accountNumber}\nAccount name: ${a.accountName}`;
  const share = async () => {
    try {
      if (typeof navigator.share === "function") await navigator.share({ title: "My naira account", text: shareText });
      else {
        await navigator.clipboard.writeText(shareText);
        toast({ title: "Account details copied", tone: "success" });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      toast({ title: "Couldn't share the account details", tone: "error" });
    }
  };

  return (
    <Card className="flex flex-col gap-3">
      <h2 className="font-medium text-text">Your naira account</h2>
      <dl className="flex flex-col gap-2 text-sm">
        <div className="flex flex-col gap-0.5">
          <dt className="text-text-muted">Bank</dt>
          <dd className="text-text">{a.bankName}</dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-text-muted">Account number</dt>
          <dd className="text-lg">
            <CopyableCode value={a.accountNumber} label="Account number" />
          </dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-text-muted">Account name</dt>
          <dd className="text-text">{a.accountName}</dd>
        </div>
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => void share()}>
          <Share2 className="h-5 w-5" aria-hidden="true" /> Share
        </Button>
        <Button
          variant="ghost"
          onClick={() =>
            check.mutate(undefined, {
              onSuccess: (r) => toast({ title: r.credited > 0 ? `${r.credited} new ${r.credited === 1 ? "deposit" : "deposits"} added` : "No new deposits", tone: r.credited > 0 ? "success" : "info" }),
              onError: (e) => toast({ title: e instanceof ApiError ? e.message : "Couldn't check for deposits", tone: "error" }),
            })
          }
          loading={check.isPending}
          loadingText="Checking…"
        >
          <RefreshCw className="h-5 w-5" aria-hidden="true" /> Check for deposits
        </Button>
      </div>
      <p className="text-sm text-text-muted">
        {s.modes.accounts.mode === "sandbox"
          ? `This is a ${s.modes.accounts.label} sandbox account. Send it test money with ${s.modes.accounts.label}'s bank simulator; real banks can't pay into it.`
          : "This is a simulated account. Real banks can't pay into it; use Simulate a deposit below."}
      </p>
      {s.canSimulateDeposit && <SimulateDeposit />}
    </Card>
  );
}

function SimulateDeposit() {
  const simulate = useSimulateDeposit();
  const { toast } = useToast();
  const [amount, setAmount] = useState("");
  const [sender, setSender] = useState("Ada Obi");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    simulate.mutate(
      { amount: amount.trim(), senderName: sender.trim() },
      {
        onSuccess: () => {
          setAmount("");
          toast({ title: "Simulated deposit received", tone: "success" });
        },
      }
    );
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-3 border-t-hairline border-border pt-3" noValidate>
      <h3 className="text-sm font-medium text-text">Simulate a deposit</h3>
      <p className="text-xs text-text-muted">Sends a signed test payment through the same webhook a real bank deposit would use.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Amount (₦)" error={simulate.error instanceof ApiError ? simulate.error.message : undefined}>
          {(p) => <Input {...p} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="5000" />}
        </Field>
        <Field label="Sender's name">{(p) => <Input {...p} value={sender} onChange={(e) => setSender(e.target.value)} maxLength={60} />}</Field>
      </div>
      <Button type="submit" variant="secondary" className="self-start" loading={simulate.isPending} loadingText="Sending…" disabled={!amount.trim()}>
        Simulate deposit
      </Button>
    </form>
  );
}

function RecentNaira({ items }: { items: NairaOpView[] }) {
  return (
    <section aria-labelledby="naira-recent-title" className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <h2 id="naira-recent-title" className="font-medium text-text">
          Latest naira activity
        </h2>
        <span className="flex-1" />
        <a href="/wallet/history" className="inline-flex min-h-tap items-center px-2 text-sm font-medium text-accent-text hover:underline">
          See all
        </a>
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-text-muted">No naira yet. Deposits, transfers, buys and sells show up here.</p>
      ) : (
        <ul className="flex flex-col">
          {items.map((op) => (
            <li key={op.opId}>
              <NairaRow item={op} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const isoDay = (d: Date) => new Date(d.getTime() + 60 * 60 * 1000).toISOString().slice(0, 10);

function StatementCard() {
  const [from, setFrom] = useState(() => isoDay(new Date(Date.now() - 30 * 86_400_000)));
  const [to, setTo] = useState(() => isoDay(new Date()));
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to) && from <= to;
  const href = (format: "csv" | "pdf") => `/api/beryva/naira/statement?from=${from}&to=${to}&format=${format}`;
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="font-medium text-text">Statements</h2>
      <p className="text-sm text-text-muted">Your naira movements with a running balance, and your crypto transfers, for the days you pick (Lagos time).</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="From">{(p) => <Input {...p} type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />}</Field>
        <Field label="To" error={valid ? undefined : "Pick an end date on or after the start."}>
          {(p) => <Input {...p} type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />}
        </Field>
      </div>
      <div className="flex flex-wrap gap-2">
        {(["pdf", "csv"] as const).map((f) => (
          <a
            key={f}
            href={valid ? href(f) : undefined}
            aria-disabled={!valid}
            download
            className={cn("inline-flex h-11 items-center gap-2 rounded border-hairline border-border-control px-4 text-sm font-medium text-text hover:bg-surface-raised", !valid && "pointer-events-none opacity-50")}
          >
            <Download className="h-5 w-5" aria-hidden="true" /> Download {f.toUpperCase()}
          </a>
        ))}
      </div>
    </Card>
  );
}
