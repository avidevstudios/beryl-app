"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, inputClassName } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { SkeletonList } from "@/components/ui/skeleton";
import { Tabs } from "@/components/ui/tabs";
import { LockBadge } from "@/components/beryva/keys/parts";
import { PersonLine, ReviewList, ReviewRow } from "@/components/beryva/send/parts";
import { NairaModeBadges } from "@/components/beryva/naira/parts";
import { goToKeyPage, isLockedError, unlockPath, useAutoLock, useKeyStatus } from "@/hooks/beryva/use-keys";
import { newIdempotencyKey } from "@/hooks/beryva/use-send";
import { useBanks, useCancelNairaOp, useDraftPayout, useDraftTransfer, useNairaRecipient, useNairaSummary, useResolveAccount } from "@/hooks/beryva/use-naira";
import { ApiError } from "@/lib/api-client";
import { formatNaira, parseNaira } from "@/lib/beryva/naira/money";
import { bankPayoutFee, MIN_TRANSFER } from "@/lib/beryva/naira/config";
import type { NairaOpView, NairaSummaryView } from "@/types/beryva-naira";

/**
 * Phase I-7: sending naira. To another Beryva user by @username (instant,
 * free) or to any Nigerian bank (the bank list, the account's name looked
 * up at the bank before the review, the fee shown). Then the review, and
 * the naira key page, where the Beryva lock confirms this exact transfer.
 */
type Mode = "user" | "bank";

export function SendNairaScreen({ initialMode }: { initialMode: Mode }) {
  const status = useKeyStatus();
  const keyStatus = status.data?.status;
  useAutoLock(keyStatus?.unlock ?? null);
  const summary = useNairaSummary(Boolean(keyStatus?.unlocked));
  const s = summary.data?.summary;
  const [mode, setMode] = useState<Mode>(initialMode);
  const [review, setReview] = useState<NairaOpView | null>(null);
  const cancel = useCancelNairaOp();

  useEffect(() => {
    if (isLockedError(summary.error) || (keyStatus?.hasWallet && !keyStatus.unlocked)) window.location.replace(unlockPath(`/wallet/naira/send${mode === "bank" ? "?to=bank" : ""}`));
  }, [summary.error, keyStatus, mode]);

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 py-6">
      <div className="flex flex-wrap items-center gap-2">
        <a href="/wallet/naira" className="inline-flex min-h-tap items-center gap-1.5 rounded text-sm font-medium text-text hover:underline">
          <ArrowLeft className="h-5 w-5" aria-hidden="true" /> Naira
        </a>
        <span className="flex-1" />
        {keyStatus?.hasWallet && <LockBadge locked={false} />}
      </div>
      <h1 className="font-display text-xl font-semibold text-text">{review ? "Review your transfer" : "Send naira"}</h1>
      <NairaModeBadges modes={s?.modes} />

      {!s ? (
        summary.error && !isLockedError(summary.error) ? (
          <p role="alert" className="text-sm text-danger">
            {summary.error instanceof ApiError ? summary.error.message : "Couldn't load your naira account."}
          </p>
        ) : (
          <SkeletonList rows={3} label="Loading your naira account" />
        )
      ) : review ? (
        <NairaReview
          op={review}
          sandbox={s.modes.accounts.mode === "sandbox"}
          onBack={() => {
            cancel.mutate(review.opId);
            setReview(null);
          }}
        />
      ) : !s.account ? (
        <Card className="flex flex-col gap-2">
          <p className="text-sm text-text">Get your naira account number first, then add money to it.</p>
          <a href="/wallet/naira" className="self-start text-sm font-medium text-accent-text hover:underline">
            Back to Naira
          </a>
        </Card>
      ) : (
        <>
          <Tabs
            label="Send to"
            items={[
              { value: "user", label: "A BitKorra user" },
              { value: "bank", label: "A bank account" },
            ]}
            value={mode}
            onChange={(v) => setMode(v as Mode)}
          />
          <p className="text-sm text-text-muted">
            Balance {formatNaira(s.balance)}. Up to {formatNaira(s.limits.perTransfer)} at a time, {formatNaira(Math.max(0, s.limits.dailyOut - s.usedToday.out))} left today.
          </p>
          {mode === "user" ? <UserForm onReviewed={setReview} /> : <BankForm summary={s} onReviewed={setReview} />}
        </>
      )}
    </div>
  );
}

function amountError(text: string): string | null {
  if (!text.trim()) return null;
  const p = parseNaira(text);
  if (!p.ok) return p.message;
  if (p.kobo < MIN_TRANSFER) return `The least you can send is ${formatNaira(MIN_TRANSFER)}.`;
  return null;
}

function UserForm({ onReviewed }: { onReviewed: (op: NairaOpView) => void }) {
  const draft = useDraftTransfer();
  const [idempotencyKey] = useState(newIdempotencyKey);
  const [username, setUsername] = useState("");
  const [lookup, setLookup] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const recipient = useNairaRecipient(lookup);

  useEffect(() => {
    const u = username.trim().replace(/^@/, "");
    const t = window.setTimeout(() => setLookup(/^[A-Za-z0-9._]{3,24}$/.test(u) ? u : null), 400);
    return () => window.clearTimeout(t);
  }, [username]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const bad = amountError(amount);
    if (!lookup || !recipient.data) return setError("Enter the username of someone who can receive naira.");
    if (bad || !amount.trim()) return setError(bad ?? "Enter an amount.");
    draft.mutate(
      { idempotencyKey, username: lookup, amount: amount.trim(), note: note.trim() || undefined },
      { onSuccess: (r) => onReviewed(r.op), onError: (err) => setError(err instanceof ApiError ? err.message : "That didn't work. Try again.") }
    );
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
      <Field label="BitKorra username" error={recipient.error instanceof ApiError ? recipient.error.message : undefined}>
        {(p) => <Input {...p} autoComplete="off" autoCapitalize="none" placeholder="@username" value={username} onChange={(e) => setUsername(e.target.value)} />}
      </Field>
      {recipient.data && (
        <Card padding="sm">
          <PersonLine person={recipient.data.recipient} />
        </Card>
      )}
      <Field label="Amount (₦)" error={amountError(amount) ?? undefined} hint="Free and instant between BitKorra users.">
        {(p) => <Input {...p} inputMode="decimal" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} />}
      </Field>
      <Field label="Note (optional)">{(p) => <Input {...p} maxLength={80} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <Button type="submit" size="lg" className="self-start" loading={draft.isPending} loadingText="Checking…">
        Review
      </Button>
    </form>
  );
}

function BankForm({ summary, onReviewed }: { summary: NairaSummaryView; onReviewed: (op: NairaOpView) => void }) {
  const banks = useBanks();
  const draft = useDraftPayout();
  const [idempotencyKey] = useState(newIdempotencyKey);
  const [filter, setFilter] = useState("");
  const [bankCode, setBankCode] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const resolved = useResolveAccount(bankCode || null, accountNumber.length === 10 ? accountNumber : null);
  const list = useMemo(() => {
    const all = banks.data?.banks ?? [];
    const f = filter.trim().toLowerCase();
    return f ? all.filter((b) => b.name.toLowerCase().includes(f) || b.code === bankCode) : all;
  }, [banks.data, filter, bankCode]);
  const parsed = parseNaira(amount);
  const fee = parsed.ok ? bankPayoutFee(parsed.kobo) : null;

  if (!summary.payoutsReady) {
    return (
      <Notice title="Bank transfers aren't set up yet">
        This server can&apos;t send to banks until its payout wallet is set. You can still send naira to BitKorra users.
      </Notice>
    );
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const bad = amountError(amount);
    if (!bankCode) return setError("Pick the bank.");
    if (!/^\d{10}$/.test(accountNumber)) return setError("Account numbers have 10 digits.");
    if (!resolved.data) return setError("Wait for the account name, and check it's who you mean to pay.");
    if (bad || !amount.trim()) return setError(bad ?? "Enter an amount.");
    draft.mutate(
      { idempotencyKey, bankCode, accountNumber, amount: amount.trim(), note: note.trim() || undefined },
      { onSuccess: (r) => onReviewed(r.op), onError: (err) => setError(err instanceof ApiError ? err.message : "That didn't work. Try again.") }
    );
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
      <Field label="Find a bank">{(p) => <Input {...p} type="search" placeholder="Type to filter" value={filter} onChange={(e) => setFilter(e.target.value)} />}</Field>
      <Field label="Bank" error={banks.error instanceof ApiError ? banks.error.message : undefined}>
        {(p) => (
          <select {...p} className={inputClassName} value={bankCode} onChange={(e) => setBankCode(e.target.value)} disabled={banks.isLoading}>
            <option value="">{banks.isLoading ? "Loading banks…" : "Pick a bank"}</option>
            {list.map((b) => (
              <option key={b.code} value={b.code}>
                {b.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Account number" error={resolved.error instanceof ApiError ? resolved.error.message : undefined}>
        {(p) => <Input {...p} inputMode="numeric" autoComplete="off" maxLength={10} value={accountNumber} onChange={(e) => setAccountNumber(e.target.value.replace(/\D/g, ""))} />}
      </Field>
      {resolved.isFetching && <p className="text-sm text-text-muted">Looking up the account name…</p>}
      {resolved.data && (
        <Card padding="sm" className="flex flex-col gap-1">
          <span className="text-sm text-text-muted">Account name at {resolved.data.account.bankName}</span>
          <span className="font-medium text-text">{resolved.data.account.accountName}</span>
          <span className="text-sm text-text-muted">
            {resolved.data.account.ownName ? "In your name." : summary.kyc.tier < 2 ? "Not in your name. At Tier 1 you can only send to accounts in your own name." : "Not in your name. Check it's who you mean to pay."}
          </span>
        </Card>
      )}
      <Field label="Amount (₦)" error={amountError(amount) ?? undefined} hint={fee !== null ? `Fee ${formatNaira(fee)}, ${formatNaira(parsed.ok ? parsed.kobo + fee : 0)} in total.` : "Fee: ₦10 up to ₦5,000, ₦25 up to ₦50,000, ₦50 above."}>
        {(p) => <Input {...p} inputMode="decimal" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} />}
      </Field>
      <Field label="Narration (optional)">{(p) => <Input {...p} maxLength={80} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <Button type="submit" size="lg" className="self-start" loading={draft.isPending} loadingText="Checking…">
        Review
      </Button>
    </form>
  );
}

/** The review of a transfer or payout, then the naira key page for the Beryva lock. */
export function NairaReview({ op, sandbox, onBack }: { op: NairaOpView; sandbox: boolean; onBack: () => void }) {
  return (
    <div className="flex flex-col gap-4">
      <ReviewList>
        <ReviewRow label="To">
          {op.counterparty ? (
            <PersonLine person={op.counterparty} />
          ) : op.bank ? (
            <span className="flex flex-col gap-0.5">
              <span className="font-medium">{op.bank.accountName}</span>
              <span className="text-text-muted">
                {op.bank.bankName}, {op.bank.accountNumber}
              </span>
              {!op.bank.ownName && <span className="text-text-muted">Not in your name</span>}
            </span>
          ) : (
            op.title
          )}
        </ReviewRow>
        <ReviewRow label="Amount" large>
          {op.amountFormatted}
        </ReviewRow>
        <ReviewRow label="Fee">{op.fee === 0 ? "Free" : op.feeFormatted}</ReviewRow>
        <ReviewRow label="Total">{op.totalFormatted}</ReviewRow>
        {op.note && <ReviewRow label="Note">{op.note}</ReviewRow>}
        <ReviewRow label="Arrives">{op.kind === "transfer" ? "Straight away" : "Usually within minutes"}</ReviewRow>
      </ReviewList>
      <Notice tone="warning" title="Check before you confirm">
        {op.kind === "payout" ? "Bank transfers can't be pulled back once they're sent." : "Transfers can't be reversed."} {sandbox ? "This is a sandbox: no real money moves." : "This is simulated: no real money moves."}
      </Notice>
      <div className="flex flex-wrap gap-2">
        <Button size="lg" onClick={() => goToKeyPage(`/wallet/keys/naira/${op.opId}`)}>
          Confirm with BitKorra lock
        </Button>
        <Button size="lg" variant="ghost" onClick={onBack}>
          Change something
        </Button>
      </div>
    </div>
  );
}
