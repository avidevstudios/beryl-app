"use client";

import { useEffect, useState, type FormEvent } from "react";
import { BadgeCheck, Download, RefreshCw, Share2 } from "lucide-react";
import { SectionLabel, TopBar } from "@/components/ui/top-bar";
import { Button, buttonVariants } from "@/components/ui/button";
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
 *
 * Phase UI: the Naira design (docs/design/new-ui/bitkorra/Naira.html): the
 * balance card with Add money and Send, the account details card, Convert
 * (buy and sell), Recent, the sandbox line. Tier, limits and statements stay.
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
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-3 px-5 pb-6 pt-6">
      <TopBar title="Naira" backHref="/wallet" backLabel="Back to Wallet" />
      <div className="flex flex-wrap gap-1.5">
        <NairaModeBadges modes={s?.modes} />
        {keyStatus?.hasWallet && <LockBadge locked={false} />}
      </div>

      {noWallet ? (
        <Card className="flex flex-col gap-3">
          <p className="text-sm text-text">Naira uses your BitKorra wallet&apos;s lock to confirm every transfer. Create your BitKorra wallet first.</p>
          <a href="/wallet" className="inline-flex h-11 items-center justify-center gap-2 self-start rounded-full bg-accent px-5 text-sm font-bold text-on-accent hover:bg-accent-hover">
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
          <Convert />
          <RecentNaira items={s.recent} />
          <StatementCard />
        </>
      )}
      <NairaSandboxNotice />
    </div>
  );
}

function BalanceCard({ summary: s }: { summary: NairaSummaryView }) {
  const tier = s.kyc.tier;
  const left = Math.max(0, s.limits.dailyOut - s.usedToday.out);
  const cantSend = !s.account || s.balance === 0;
  return (
    <Card className="flex flex-col p-[18px]">
      <span className="text-xs text-text-muted">Naira balance</span>
      <span className="mt-1 text-[32px] font-extrabold leading-tight tabular-nums text-text">{formatNaira(s.balance)}</span>
      <div className="mt-4 grid grid-cols-2 gap-2.5">
        <a href="#naira-account" className={buttonVariants({ size: "lg" })}>
          Add money
        </a>
        <a href="/wallet/naira/send" aria-disabled={cantSend} className={cn(buttonVariants({ variant: "secondary", size: "lg" }), cantSend && "pointer-events-none opacity-50")}>
          Send naira
        </a>
      </div>
      <div className="mt-4 flex flex-col gap-1 border-t border-border-row pt-3 text-[13px]">
        <span className="flex items-center gap-2 font-semibold text-text">
          <BadgeCheck className="h-4 w-4 text-accent" aria-hidden="true" /> Tier {tier}
          <a href="/wallet/naira/verify" className="inline-flex min-h-tap items-center font-semibold text-accent-text hover:text-accent-hover">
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

/** "Convert": buy and sell crypto for naira (one trade screen, opened on the right side). */
function Convert() {
  return (
    <section aria-labelledby="naira-convert-title">
      <SectionLabel id="naira-convert-title">Convert</SectionLabel>
      <div className="grid grid-cols-2 gap-2.5">
        <a href="/wallet/naira/trade?side=buy" className="rounded-[18px] border border-border bg-surface p-3.5 transition-colors duration-fast hover:bg-surface-raised">
          <span className="block text-sm font-bold text-text">Buy crypto</span>
          <span className="mt-0.5 block text-xs text-text-muted">Naira to USDC</span>
        </a>
        <a href="/wallet/naira/trade?side=sell" className="rounded-[18px] border border-border bg-surface p-3.5 transition-colors duration-fast hover:bg-surface-raised">
          <span className="block text-sm font-bold text-text">Sell crypto</span>
          <span className="mt-0.5 block text-xs text-text-muted">USDC to naira</span>
        </a>
      </div>
    </section>
  );
}

function AccountCard({ summary: s }: { summary: NairaSummaryView }) {
  const open = useOpenNairaAccount();
  const check = useCheckDeposits();
  const { toast } = useToast();
  const a = s.account;

  if (!a) {
    return (
      <Card id="naira-account" className="flex scroll-mt-4 flex-col gap-3">
        <h2 className="text-section text-text">Your naira account number</h2>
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
    <Card id="naira-account" className="flex scroll-mt-4 flex-col gap-3 py-1">
      <h2 className="sr-only">Your naira account</h2>
      <dl className="flex flex-col divide-y divide-border-row text-sm">
        <div className="flex items-center justify-between gap-3 py-3">
          <dt className="text-text-muted">Account number</dt>
          <dd>
            <CopyableCode value={a.accountNumber} label="Account number" />
          </dd>
        </div>
        <div className="flex justify-between gap-3 py-3">
          <dt className="text-text-muted">Bank</dt>
          <dd className="text-right text-text">{a.bankName}</dd>
        </div>
        <div className="flex justify-between gap-3 py-3">
          <dt className="text-text-muted">Account name</dt>
          <dd className="text-right text-text">{a.accountName}</dd>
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
      <p className="pb-3 text-xs leading-normal text-text-muted">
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
    <form onSubmit={submit} className="flex flex-col gap-3 border-t border-border-row pb-4 pt-3" noValidate>
      <h3 className="text-sm font-semibold text-text">Simulate a deposit</h3>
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
    <section aria-labelledby="naira-recent-title">
      <div className="flex items-center justify-between gap-3">
        <SectionLabel id="naira-recent-title">Recent</SectionLabel>
        <a href="/wallet/history" className="mt-3 inline-flex min-h-tap items-center px-1 text-[13px] font-semibold text-accent-text hover:text-accent-hover">
          See all
        </a>
      </div>
      {items.length === 0 ? (
        <p className="card-list py-4 text-sm text-text-muted">No naira yet. Deposits, transfers, buys and sells show up here.</p>
      ) : (
        <ul className="card-list">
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
      <h2 className="text-section text-text">Statements</h2>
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
            className={cn(buttonVariants({ variant: "secondary" }), !valid && "pointer-events-none opacity-50")}
          >
            <Download className="h-5 w-5" aria-hidden="true" /> Download {f.toUpperCase()}
          </a>
        ))}
      </div>
    </Card>
  );
}
