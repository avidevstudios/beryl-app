"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Fingerprint } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Notice } from "@/components/ui/notice";
import { Badge } from "@/components/ui/badge";
import { useKeyContext } from "@/components/beryva/keys/lock-check";
import { PinField, errorText } from "@/components/beryva/keys/parts";
import { ReviewList, ReviewRow } from "@/components/beryva/send/parts";
import { api, ApiError } from "@/lib/api-client";
import { keys } from "@/lib/beryva/keys/key-client";
import { confirmSendWithPasskey, confirmSendWithPin } from "@/lib/beryva/keys/send-flows";
import { passkeysSupported, PasskeyCancelledError } from "@/lib/beryva/keys/webauthn";
import { PIN_LENGTH } from "@/lib/beryva/keys/slots";
import { PIN_LIMITS } from "@/lib/beryva/limits";
import type { NairaOpView } from "@/types/beryva-naira";

/**
 * Phase I-7: the naira key page (/wallet/keys/naira/[opId]). The Beryva
 * lock confirms one reviewed naira transfer, bank payout or buy: the PIN's
 * lock proof or the passkey's challenge covers the operation's intent hash
 * (what moves, to whom, the quote), the server keeps a one-time approval
 * for this session, and confirming uses it up. The key worker opens the
 * wallet only to make that proof, then forgets it: nothing is signed for
 * a network here.
 *
 * Key pages allow no outside images (stricter CSP), so people show by name.
 */
type Stage = { kind: "loading" } | { kind: "ready" } | { kind: "confirming" } | { kind: "blocked"; message: string; back: string };

const BACK: Record<NairaOpView["kind"], string> = { transfer: "/wallet/naira/send", payout: "/wallet/naira/send?to=bank", buy: "/wallet/naira/trade", deposit: "/wallet/naira", sell: "/wallet/naira/trade" };

export function NairaConfirm({ userId, opId }: { userId: string; opId: string }) {
  const { ctx, error: ctxError, reload } = useKeyContext(userId);
  const [op, setOp] = useState<NairaOpView | null>(null);
  const [stage, setStage] = useState<Stage>({ kind: "loading" });
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<"pin" | "passkey" | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    api
      .get<{ op: NairaOpView }>(`/api/beryva/naira/ops/${opId}`)
      .then(({ op: o }) => {
        setOp(o);
        if (o.status !== "draft") window.location.assign(`/wallet/naira/op/${o.opId}`);
        else if (!o.intentHash || (o.expiresAt && Date.parse(o.expiresAt) <= Date.now())) setStage({ kind: "blocked", message: o.kind === "buy" ? "This quote expired. Get a new one." : "This review expired. Start again.", back: BACK[o.kind] });
        else setStage({ kind: "ready" });
      })
      .catch((err) => setStage({ kind: "blocked", message: errorText(err, "Couldn't load this transfer. Start again."), back: "/wallet/naira" }));
  }, [opId]);

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  if (ctxError) return <p role="alert" className="text-sm text-danger">{ctxError}</p>;
  if (stage.kind === "blocked") {
    return (
      <Card className="flex flex-col gap-3">
        <p role="alert" className="text-sm text-text">
          {stage.message}
        </p>
        <a href={stage.back} className="inline-flex h-11 items-center justify-center gap-2 self-start rounded-full border border-border-control bg-surface px-5 text-sm font-bold text-text hover:bg-surface-raised">
          Start again
        </a>
      </Card>
    );
  }
  if (!ctx || !op || stage.kind === "loading") return <p className="text-sm text-text-muted">Getting it ready…</p>;

  const device = ctx.status.device;
  const canPasskey = ctx.status.passkeyCount > 0 && passkeysSupported();
  const lockedUntil = device?.lockedUntil ?? null;
  const secondsLeft = op.expiresAt ? Math.max(0, Math.ceil((Date.parse(op.expiresAt) - now) / 1000)) : null;
  const quoteGone = op.kind === "buy" && secondsLeft === 0;

  const finish = async () => {
    setStage({ kind: "confirming" });
    await keys.wipe().catch(() => undefined);
    try {
      const res = await api.post<{ op: NairaOpView }>(`/api/beryva/naira/ops/${opId}/confirm`);
      window.location.assign(`/wallet/naira/op/${res.op.opId}?done=1`);
    } catch (err) {
      setStage({ kind: "blocked", message: errorText(err, "That didn't go through. Nothing moved."), back: BACK[op.kind] });
    }
  };

  const fail = async (err: unknown) => {
    await keys.wipe().catch(() => undefined);
    setStage({ kind: "ready" });
    if (err instanceof PasskeyCancelledError) setError("The passkey request was cancelled. Nothing moved.");
    else if (err instanceof ApiError && (err.code === "pin_locked" || err.code === "pin_disabled")) {
      await reload();
      setError(err.message);
    } else if (err instanceof ApiError && err.code === "send_unknown") setError(op.kind === "buy" ? "This quote expired. Get a new one." : "This review expired. Start again.");
    else setError(errorText(err, "That didn't work. Nothing moved. Try again."));
  };

  const submitPin = async (e: FormEvent) => {
    e.preventDefault();
    if (!ctx.local || pin.length !== PIN_LENGTH) {
      setError(`Enter your ${PIN_LENGTH}-digit PIN.`);
      return;
    }
    setPending("pin");
    setError(null);
    try {
      const result = await confirmSendWithPin({ userId, deviceId: ctx.local.deviceId, pin, sendId: opId, intentHash: op.intentHash! });
      setPin("");
      if (!result.ok) {
        await keys.wipe().catch(() => undefined);
        if ("wrongPin" in result) {
          const left = result.device.attemptsLeft;
          setError(
            result.device.pinDisabled
              ? `That PIN was wrong ${PIN_LIMITS.wipeAfter} times, so it no longer works on this device. Nothing moved.`
              : `That PIN isn't right. Nothing moved. ${left} ${left === 1 ? "try" : "tries"} left before the PIN stops working on this device.`
          );
          await reload();
        }
        return;
      }
      await finish();
    } catch (err) {
      setPin("");
      await fail(err);
    } finally {
      setPending(null);
    }
  };

  const usePasskey = async () => {
    setPending("passkey");
    setError(null);
    try {
      const result = await confirmSendWithPasskey({ userId, sendId: opId, intentHash: op.intentHash!, deviceId: ctx.local?.deviceId ?? null, hasGateSlot: Boolean(ctx.local?.hasGateSlot && device?.gateSet) });
      if (!result.ok) {
        await keys.wipe().catch(() => undefined);
        setError(
          "reason" in result && result.reason === "no_gate"
            ? "This passkey can't confirm on this device yet. Use your PIN, then turn on passkey sends in BitKorra security."
            : "This device didn't give the passkey's secret, so it can't confirm here. Use your PIN instead."
        );
        return;
      }
      await finish();
    } catch (err) {
      await fail(err);
    } finally {
      setPending(null);
    }
  };

  const confirming = stage.kind === "confirming";
  const who = op.counterparty ? `${op.counterparty.name} (@${op.counterparty.username})` : op.bank ? `${op.bank.accountName}, ${op.bank.bankName} ${op.bank.accountNumber}` : op.title;
  const button = op.kind === "buy" ? "Confirm and buy" : "Confirm and send";

  return (
    <div className="flex flex-col gap-4">
      <span className="flex flex-wrap gap-1.5">
        <Badge tone="warning">{op.provider === "monnify" ? "Sandbox" : "Simulated"}: no real money</Badge>
      </span>
      <p className="text-sm text-text">Your BitKorra lock confirms exactly this:</p>
      <ReviewList>
        {op.kind === "buy" && op.trade ? (
          <>
            <ReviewRow label="You buy" large>
              {op.trade.cryptoFormatted} <span className="text-base text-text-muted">{op.trade.asset}</span>
            </ReviewRow>
            <ReviewRow label="Rate">{op.trade.rateFormatted}</ReviewRow>
            <ReviewRow label="Delivered to">
              <span className="flex flex-col gap-1">
                <span>Your BitKorra wallet on {op.trade.network}</span>
                <code className="break-all font-mono text-sm">{op.trade.toAddress}</code>
              </span>
            </ReviewRow>
          </>
        ) : (
          <ReviewRow label="To">{who}</ReviewRow>
        )}
        <ReviewRow label={op.kind === "buy" ? "Naira" : "Amount"} large={op.kind !== "buy"}>
          {op.amountFormatted}
        </ReviewRow>
        <ReviewRow label="Fee">{op.fee === 0 ? "Free" : op.feeFormatted}</ReviewRow>
        <ReviewRow label="Total">{op.totalFormatted}</ReviewRow>
      </ReviewList>
      {op.kind === "buy" && secondsLeft !== null && (
        <p role="status" aria-live="polite" className={quoteGone ? "text-sm font-medium text-danger" : "text-sm text-text"}>
          {quoteGone ? "This quote expired. Nothing moved." : `This rate holds for ${secondsLeft} ${secondsLeft === 1 ? "second" : "seconds"}.`}
        </p>
      )}
      <Notice tone="warning" title="Check before you confirm">
        {op.kind === "payout" ? "Bank transfers can't be pulled back once they're sent." : op.kind === "buy" ? "Buys can't be reversed." : "Transfers can't be reversed."}
      </Notice>

      <Card className="flex flex-col gap-3">
        {confirming ? (
          <p role="status" className="text-sm text-text">
            Confirming…
          </p>
        ) : quoteGone ? (
          <a href={BACK.buy} className="inline-flex h-11 items-center justify-center gap-2 self-start rounded-full bg-accent px-5 text-sm font-bold text-on-accent hover:bg-accent-hover">
            Get a new quote
          </a>
        ) : ctx.pinUsable ? (
          <form onSubmit={(e) => void submitPin(e)} className="flex flex-col gap-3" noValidate>
            {lockedUntil && (
              <Notice tone="warning" title="Too many wrong PINs">
                Try again after {new Date(lockedUntil).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.
              </Notice>
            )}
            <PinField label="BitKorra PIN" value={pin} onChange={setPin} error={error} autoFocus disabled={Boolean(lockedUntil) || pending !== null} />
            <div className="flex flex-wrap gap-2">
              {!lockedUntil && (
                <Button type="submit" size="lg" loading={pending === "pin"} loadingText="Checking…" disabled={pending === "passkey"}>
                  {button}
                </Button>
              )}
              {canPasskey && (
                <Button type="button" size="lg" variant="secondary" onClick={() => void usePasskey()} loading={pending === "passkey"} loadingText="Waiting for passkey…">
                  <Fingerprint className="h-5 w-5" aria-hidden="true" /> Use a passkey
                </Button>
              )}
            </div>
          </form>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-text">{canPasskey ? "Confirm with your passkey." : "Your PIN isn't on this device, and there's no passkey to use here."}</p>
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            {canPasskey ? (
              <Button size="lg" onClick={() => void usePasskey()} loading={pending === "passkey"} loadingText="Waiting for passkey…" className="self-start">
                <Fingerprint className="h-5 w-5" aria-hidden="true" /> Confirm with a passkey
              </Button>
            ) : (
              <a href="/wallet/keys/restore" className="text-sm font-medium text-accent-text hover:underline">
                Restore your wallet on this device
              </a>
            )}
          </div>
        )}
        {!confirming && (
          <Button
            variant="ghost"
            className="self-start"
            onClick={() => {
              void api
                .delete(`/api/beryva/naira/ops/${opId}`)
                .catch(() => undefined)
                .finally(() => window.location.assign("/wallet/naira"));
            }}
          >
            Cancel
          </Button>
        )}
      </Card>
    </div>
  );
}
