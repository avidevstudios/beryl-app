"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Fingerprint } from "lucide-react";
import type { Hex } from "viem";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Notice } from "@/components/ui/notice";
import { NeverAskForKeys } from "@/components/beryva/testnet";
import { useKeyContext } from "@/components/beryva/keys/lock-check";
import { PinField, errorText } from "@/components/beryva/keys/parts";
import { IRREVERSIBLE, ReviewList, ReviewRow } from "@/components/beryva/send/parts";
import { api, ApiError } from "@/lib/api-client";
import { keys } from "@/lib/beryva/keys/key-client";
import { confirmSendWithPasskey, confirmSendWithPin, registerBtcChange, signAndSubmit } from "@/lib/beryva/keys/send-flows";
import { passkeysSupported, PasskeyCancelledError } from "@/lib/beryva/keys/webauthn";
import { describeEvm } from "@/lib/beryva/tx/evm";
import { describeSol, decodeSolMessage } from "@/lib/beryva/tx/sol";
import { describeBtc } from "@/lib/beryva/tx/btc";
import { formatAmount } from "@/lib/beryva/units";
import { WALLET_NETWORKS, walletAsset } from "@/lib/beryva/networks";
import { PIN_LENGTH } from "@/lib/beryva/keys/slots";
import { PIN_LIMITS } from "@/lib/beryva/limits";
import { PREPARE_FRESH_SECONDS } from "@/lib/beryva/send-config";
import type { PreparedSendView, SendView } from "@/types/beryva";

/**
 * Phase I-5: the confirm key page (docs/beryva-key-design.md 6.3). It
 * shows what will actually be signed, read from the unsigned transaction
 * itself (not from the server's description), and refuses to go on if the
 * two differ. The Beryva lock replaces the buttons in place
 * (DESIGN_SPEC.md section 9, rule 2): the PIN or a passkey confirms this
 * transaction only, the key worker signs it and forgets the wallet, and
 * the server relays it.
 *
 * Key pages allow no outside images (stricter CSP), so the recipient shows
 * with initials instead of their photo.
 */
interface Decoded {
  to: string;
  amount: bigint;
  fee: bigint;
}

function decode(p: PreparedSendView): Decoded {
  const s = p.send;
  if (s.asset === "ETH" || s.asset === "USDC") {
    const d = describeEvm(p.unsigned.payload as Hex);
    if (d.asset !== s.asset) throw new Error("asset");
    return { to: d.to, amount: d.amount, fee: d.maxFee };
  }
  if (s.asset === "SOL") {
    const d = describeSol(decodeSolMessage(p.unsigned.payload));
    if (d.from !== s.from) throw new Error("from");
    return { to: d.to, amount: d.lamports, fee: d.fee };
  }
  const d = describeBtc(p.unsigned.payload, p.ownBtc ?? []);
  if (d.txid !== p.unsigned.intentHash) throw new Error("txid");
  return { to: d.to, amount: d.amount, fee: d.fee };
}

function matches(p: PreparedSendView, d: Decoded): boolean {
  return d.to.toLowerCase() === p.send.to.toLowerCase() && d.amount.toString() === p.send.amount;
}

type Stage = { kind: "loading" } | { kind: "ready" } | { kind: "sending" } | { kind: "done"; send: SendView } | { kind: "blocked"; message: string };

export function SendConfirm({ userId, sendId }: { userId: string; sendId: string }) {
  const { ctx, error: ctxError, reload } = useKeyContext(userId);
  const [prepared, setPrepared] = useState<{ view: PreparedSendView; decoded: Decoded; at: number } | null>(null);
  const [stage, setStage] = useState<Stage>({ kind: "loading" });
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<"pin" | "passkey" | null>(null);

  const prepare = useCallback(async (): Promise<{ view: PreparedSendView; decoded: Decoded; at: number } | null> => {
    try {
      const view = await api.post<PreparedSendView>(`/api/beryva/sends/${sendId}/prepare`);
      let decoded: Decoded;
      try {
        decoded = decode(view);
      } catch {
        setStage({ kind: "blocked", message: "This transaction isn't one Beryva can show you clearly, so it won't be signed. Start the send again." });
        return null;
      }
      if (!matches(view, decoded)) {
        setStage({ kind: "blocked", message: "The transaction doesn't match the send you reviewed, so it won't be signed. Start the send again." });
        return null;
      }
      const next = { view, decoded, at: Date.now() };
      setPrepared(next);
      setStage({ kind: "ready" });
      return next;
    } catch (err) {
      setStage({ kind: "blocked", message: errorText(err, "Couldn't get this send ready. Try again.") });
      return null;
    }
  }, [sendId]);

  useEffect(() => {
    void prepare();
  }, [prepare]);

  if (ctxError) return <p role="alert" className="text-sm text-danger">{ctxError}</p>;
  if (stage.kind === "blocked") {
    return (
      <Card className="flex flex-col gap-3">
        <p role="alert" className="text-sm text-text">
          {stage.message}
        </p>
        <a href="/wallet/send" className="inline-flex h-11 items-center self-start rounded border-hairline border-border-control px-4 text-sm font-medium text-text hover:bg-surface-raised">
          Start a new send
        </a>
      </Card>
    );
  }
  if (!ctx || !prepared || stage.kind === "loading") return <p className="text-sm text-text-muted">Getting the transaction ready…</p>;

  const s = prepared.view.send;
  const meta = walletAsset(s.asset)!;
  const net = WALLET_NETWORKS[meta.network];
  const feeText = `${formatAmount(prepared.decoded.fee, net.feeDecimals, 9)} ${net.feeSymbol}`;
  const sameCoin = net.feeSymbol === meta.symbol;
  const device = ctx.status.device;
  const canPasskey = ctx.status.passkeyCount > 0 && passkeysSupported();
  const lockedUntil = device?.lockedUntil ?? null;

  /** The lock check opened the wallet in the worker: register the change address if needed, sign, relay. */
  const finish = async (current: { view: PreparedSendView }) => {
    setStage({ kind: "sending" });
    if (!ctx.status.btcChangeRegistered) await registerBtcChange(userId);
    const res = await signAndSubmit<{ send: SendView }>(sendId, {
      asset: s.asset,
      payload: current.view.unsigned.payload,
      intentHash: current.view.unsigned.intentHash,
      expect: { to: current.view.send.to, amount: current.view.send.amount },
    });
    if (res.send.status === "failed") {
      setStage({ kind: "done", send: res.send });
      return;
    }
    window.location.assign(res.send.transferId ? `/wallet/tx/${res.send.transferId}?sent=1` : "/wallet/history");
  };

  /** Solana's blockhash and gas prices go stale: rebuild before the lock check, and stop if what's paid changed. */
  const fresh = async () => {
    if (Date.now() - prepared.at < PREPARE_FRESH_SECONDS * 1000 && s.asset !== "SOL") return prepared;
    const next = await prepare();
    if (!next) return null;
    if (next.view.send.amount !== s.amount) {
      setError("The amount changed because the network fee changed. Check it and confirm again.");
      return null;
    }
    return next;
  };

  const fail = async (err: unknown) => {
    await keys.wipe().catch(() => undefined);
    setStage({ kind: "ready" });
    if (err instanceof PasskeyCancelledError) setError("The passkey request was cancelled. Nothing was sent.");
    else if (err instanceof ApiError && (err.code === "pin_locked" || err.code === "pin_disabled")) {
      await reload();
      setError(err.message);
    } else setError(errorText(err, "That didn't work. Nothing was sent. Try again."));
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
      const current = await fresh();
      if (!current) return;
      const result = await confirmSendWithPin({ userId, deviceId: ctx.local.deviceId, pin, sendId, intentHash: current.view.unsigned.intentHash });
      setPin("");
      if (!result.ok) {
        await keys.wipe().catch(() => undefined);
        if ("wrongPin" in result) {
          const left = result.device.attemptsLeft;
          setError(
            result.device.pinDisabled
              ? `That PIN was wrong ${PIN_LIMITS.wipeAfter} times, so it no longer works on this device. Nothing was sent.`
              : `That PIN isn't right. Nothing was sent. ${left} ${left === 1 ? "try" : "tries"} left before the PIN stops working on this device.`
          );
          await reload();
        }
        return;
      }
      await finish(current);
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
      const current = await fresh();
      if (!current) return;
      const result = await confirmSendWithPasskey({
        userId,
        sendId,
        intentHash: current.view.unsigned.intentHash,
        deviceId: ctx.local?.deviceId ?? null,
        hasGateSlot: Boolean(ctx.local?.hasGateSlot && device?.gateSet),
      });
      if (!result.ok) {
        await keys.wipe().catch(() => undefined);
        setError(
          "reason" in result && result.reason === "no_gate"
            ? "This passkey can't confirm sends on this device yet. Use your PIN, then turn on passkey sends in Beryva security."
            : "This device didn't give the passkey's secret, so it can't confirm sends here. Use your PIN instead."
        );
        return;
      }
      await finish(current);
    } catch (err) {
      await fail(err);
    } finally {
      setPending(null);
    }
  };

  if (stage.kind === "done") {
    return (
      <Card className="flex flex-col gap-3">
        <h2 className="font-medium text-text">It wasn&apos;t sent</h2>
        <p role="alert" className="text-sm text-text">
          {stage.send.failure ?? "The network refused it. Nothing left your wallet."}
        </p>
        <a href="/wallet/send" className="inline-flex h-11 items-center self-start rounded bg-accent px-4 text-sm font-medium text-on-accent hover:bg-accent-hover">
          Try again
        </a>
      </Card>
    );
  }

  const sending = stage.kind === "sending";
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-text">This is what your Beryva wallet will sign.</p>
      <ReviewList>
        <ReviewRow label="To">
          <span className="flex flex-col gap-2">
            {s.recipient && (
              <span className="flex items-center gap-2">
                <Avatar src={null} name={s.recipient.name} size="md" />
                <span className="flex flex-col">
                  <span className="font-medium">{s.recipient.name}</span>
                  <span className="text-xs text-text-muted">@{s.recipient.username}</span>
                </span>
              </span>
            )}
            <code className="break-all font-mono text-sm">{prepared.decoded.to}</code>
          </span>
        </ReviewRow>
        <ReviewRow label="Network">{s.network}</ReviewRow>
        <ReviewRow label="Amount" large>
          {formatAmount(prepared.decoded.amount, meta.decimals, 9)} <span className="text-base text-text-muted">{meta.symbol}</span>
        </ReviewRow>
        <ReviewRow label="Network fee">Up to {feeText}</ReviewRow>
        <ReviewRow label="Total">
          {sameCoin ? `Up to ${formatAmount(prepared.decoded.amount + prepared.decoded.fee, meta.decimals, 9)} ${meta.symbol}` : `${formatAmount(prepared.decoded.amount, meta.decimals, 9)} ${meta.symbol} plus up to ${feeText}`}
        </ReviewRow>
        <ReviewRow label="Estimated time">{s.estimatedTime}</ReviewRow>
      </ReviewList>
      <Notice tone="warning" title="Check before you confirm">
        {IRREVERSIBLE} This is a test network: nothing here has real money value.
      </Notice>

      <Card className="flex flex-col gap-3">
        {sending ? (
          <p role="status" className="text-sm text-text">
            Signing and sending…
          </p>
        ) : ctx.pinUsable ? (
          <form onSubmit={(e) => void submitPin(e)} className="flex flex-col gap-3" noValidate>
            {lockedUntil && (
              <Notice tone="warning" title="Too many wrong PINs">
                Try again after {new Date(lockedUntil).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.
              </Notice>
            )}
            <PinField label="Beryva PIN" value={pin} onChange={setPin} error={error} autoFocus disabled={Boolean(lockedUntil) || pending !== null} />
            <div className="flex flex-wrap gap-2">
              {!lockedUntil && (
                <Button type="submit" size="lg" loading={pending === "pin"} loadingText="Checking…" disabled={pending === "passkey"}>
                  Confirm and send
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
        {!sending && (
          <Button
            variant="ghost"
            className="self-start"
            onClick={() => {
              void api
                .delete(`/api/beryva/sends/${sendId}`)
                .catch(() => undefined)
                .finally(() => window.location.assign(s.chat?.chatId ? `/chat/${s.chat.chatId}` : s.chat?.groupId ? `/groups/${s.chat.groupId}` : "/wallet"));
            }}
          >
            Cancel send
          </Button>
        )}
      </Card>
      <NeverAskForKeys />
    </div>
  );
}
