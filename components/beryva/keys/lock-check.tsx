"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Fingerprint, Lock } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Notice } from "@/components/ui/notice";
import { PinField, errorText } from "@/components/beryva/keys/parts";
import { api, ApiError } from "@/lib/api-client";
import { keys } from "@/lib/beryva/keys/key-client";
import { passkeyTry, pinTry } from "@/lib/beryva/keys/flows";
import { registerBtcChange } from "@/lib/beryva/keys/send-flows";
import { passkeysSupported, PasskeyCancelledError } from "@/lib/beryva/keys/webauthn";
import { PIN_LENGTH } from "@/lib/beryva/keys/slots";
import { PIN_LIMITS } from "@/lib/beryva/limits";
import type { DeviceInfo } from "@/lib/beryva/keys/worker-protocol";
import type { KeyStatusView } from "@/types/beryva";

/**
 * Phase I-4: the Beryva lock check. PIN (this device) or a passkey. Used by
 * the lock screen and by every step that needs a fresh check (show phrase,
 * change PIN, add a passkey). On success the key worker holds the opened
 * wallet for the next step (except a plain passkey unlock, which only
 * opens the Wallet area and needs no keys).
 */
export type CheckIntent = "unlock" | "show_phrase" | "change_pin" | "add_passkey";

export interface KeyContext {
  status: KeyStatusView;
  local: DeviceInfo | null;
  /** This browser holds a working PIN slot for the account's wallet. */
  pinUsable: boolean;
}

export async function loadKeyContext(userId: string): Promise<KeyContext> {
  const local = await keys.deviceInfo(userId);
  const q = local ? `?deviceId=${encodeURIComponent(local.deviceId)}` : "";
  const { status } = await api.get<{ status: KeyStatusView }>(`/api/beryva/keys/status${q}`);
  const d = status.device;
  const pinUsable = Boolean(local?.hasPinSlot && d && d.status === "active" && d.current && d.pinSet && !d.pinDisabled);
  return { status, local, pinUsable };
}

export function useKeyContext(userId: string) {
  const [ctx, setCtx] = useState<KeyContext | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      setError(null);
      setCtx(await loadKeyContext(userId));
    } catch (err) {
      setError(errorText(err, "Couldn't load your BitKorra wallet. Try again."));
    }
  }, [userId]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { ctx, error, reload };
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function LockCheck({
  userId,
  ctx,
  intent,
  submitLabel,
  onDone,
  onReload,
}: {
  userId: string;
  ctx: KeyContext;
  intent: CheckIntent;
  submitLabel: string;
  onDone: () => void;
  onReload: () => Promise<void>;
}) {
  const [pin, setPin] = useState("");
  const [pending, setPending] = useState<"pin" | "passkey" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const device = ctx.status.device;
  const canPasskey = ctx.status.passkeyCount > 0 && passkeysSupported();
  const lockedUntil = device?.lockedUntil ?? null;

  const submitPin = async (e: FormEvent) => {
    e.preventDefault();
    if (!ctx.local || pin.length !== PIN_LENGTH) {
      setError(`Enter your ${PIN_LENGTH}-digit PIN.`);
      return;
    }
    setPending("pin");
    setError(null);
    try {
      const result = await pinTry({ userId, deviceId: ctx.local.deviceId, pin, intent });
      if (result.ok) {
        setPin("");
        // A plain unlock needs no keys: drop the opened wallet at once. Other steps use it next.
        // Phase I-5: while it's open, register the Bitcoin change address if the server doesn't have it yet.
        if (intent === "unlock") {
          if (!ctx.status.btcChangeRegistered) await registerBtcChange(userId);
          await keys.wipe();
        }
        onDone();
        return;
      }
      setPin("");
      await keys.wipe().catch(() => undefined);
      const left = result.device.attemptsLeft;
      setError(
        result.device.pinDisabled
          ? `That PIN was wrong ${PIN_LIMITS.wipeAfter} times, so it no longer works on this device.`
          : `That PIN isn't right. ${left} ${left === 1 ? "try" : "tries"} left before the PIN stops working on this device.`
      );
      await onReload();
    } catch (err) {
      setPin("");
      await keys.wipe().catch(() => undefined);
      if (err instanceof ApiError && (err.code === "pin_locked" || err.code === "pin_disabled")) await onReload();
      setError(errorText(err));
    } finally {
      setPending(null);
    }
  };

  const usePasskey = async () => {
    setPending("passkey");
    setError(null);
    try {
      const result = await passkeyTry({ userId, intent, deviceId: intent === "change_pin" ? ctx.local?.deviceId : undefined });
      if (result.ok) onDone();
      else
        setError(
          result.reason === "no_slot"
            ? "That passkey can unlock BitKorra but can't open your wallet on its own. Use your PIN instead."
            : "This device didn't give the passkey's secret (PRF), so it can't open your wallet here. Use your PIN instead."
        );
    } catch (err) {
      setError(err instanceof PasskeyCancelledError ? "The passkey request was cancelled. Try again when you're ready." : errorText(err));
    } finally {
      setPending(null);
    }
  };

  // Phase UI: the plain unlock is the Unlock design: no card, dots and a number pad, the passkey on the pad.
  const pad = intent === "unlock";
  const Frame = pad ? "div" : Card;
  return (
    <Frame className="flex flex-col gap-4">
      {ctx.pinUsable ? (
        <form onSubmit={submitPin} className="flex flex-col gap-3" noValidate>
          {pad && (
            <div className="flex flex-col items-center text-center">
              <span className="flex h-16 w-16 items-center justify-center rounded-[20px] bg-accent/12 text-accent">
                <Lock className="h-7 w-7" aria-hidden="true" />
              </span>
              <h2 className="mt-4 text-[22px] font-extrabold text-text">Enter your PIN</h2>
              <p className="mt-1.5 text-[13px] text-text-2">Your PIN opens your wallet on this device.</p>
            </div>
          )}
          {lockedUntil ? (
            <Notice tone="warning" title="Too many wrong PINs">
              Try again after {formatTime(lockedUntil)}. {device ? `${device.attemptsLeft} ${device.attemptsLeft === 1 ? "try is" : "tries are"} left before the PIN stops working on this device.` : ""}
            </Notice>
          ) : null}
          <PinField
            label="BitKorra PIN"
            value={pin}
            onChange={setPin}
            error={error}
            autoFocus
            disabled={Boolean(lockedUntil) || pending !== null}
            pad={pad}
            padExtra={
              pad && canPasskey ? (
                <button
                  type="button"
                  aria-label="Use a passkey"
                  onClick={() => void usePasskey()}
                  disabled={pending !== null}
                  className="flex h-16 w-16 items-center justify-center rounded-full text-accent hover:bg-surface disabled:opacity-50"
                >
                  <Fingerprint className={cn("h-7 w-7", pending === "passkey" && "animate-pulse")} aria-hidden="true" />
                </button>
              ) : undefined
            }
          />
          <div className={cn("flex flex-wrap gap-2", pad && "mt-2 flex-col")}>
            {!lockedUntil && (
              <Button type="submit" size={pad ? "lg" : "md"} loading={pending === "pin"} loadingText="Checking…" disabled={pending === "passkey"} className={pad ? "w-full" : undefined}>
                {submitLabel}
              </Button>
            )}
            {canPasskey && !pad && (
              <Button type="button" variant="secondary" onClick={() => void usePasskey()} loading={pending === "passkey"} loadingText="Waiting for passkey…">
                <Fingerprint className="h-5 w-5" aria-hidden="true" /> Use a passkey
              </Button>
            )}
          </div>
          <p className={cn("text-xs text-text-muted", pad && "text-center")}>Checking a PIN takes a second or two on purpose: it makes guessing slow.</p>
        </form>
      ) : (
        <div className="flex flex-col gap-3">
          <Notice title={device?.pinDisabled ? "The PIN on this device is turned off" : "Your PIN isn't on this device"}>
            {device?.pinDisabled
              ? `It was entered wrong ${PIN_LIMITS.wipeAfter} times. Use a passkey or your recovery phrase, then set a new PIN.`
              : "Use a passkey, or restore the wallet on this device with your recovery phrase."}
          </Notice>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {canPasskey && (
              <Button onClick={() => void usePasskey()} loading={pending === "passkey"} loadingText="Waiting for passkey…">
                <Fingerprint className="h-5 w-5" aria-hidden="true" /> Use a passkey
              </Button>
            )}
            <a href="/wallet/keys/restore" className="inline-flex min-h-tap items-center rounded px-2 text-sm font-medium text-accent-text hover:underline">
              Restore with recovery phrase
            </a>
          </div>
        </div>
      )}
    </Frame>
  );
}
