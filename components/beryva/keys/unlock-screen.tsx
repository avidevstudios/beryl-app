"use client";

import { useEffect, useState } from "react";
import { Fingerprint } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Notice } from "@/components/ui/notice";
import { NeverAskForKeys } from "@/components/beryva/testnet";
import { LockCheck, useKeyContext } from "@/components/beryva/keys/lock-check";
import { NewPinForm } from "@/components/beryva/keys/new-pin-form";
import { errorText } from "@/components/beryva/keys/parts";
import { keys } from "@/lib/beryva/keys/key-client";
import { joinAsDevice, passkeyTry, pinTry } from "@/lib/beryva/keys/flows";
import { passkeysSupported, PasskeyCancelledError } from "@/lib/beryva/keys/webauthn";

/**
 * Phase I-4: the Beryva lock screen. With a PIN on this device: the PIN or
 * a passkey. On a new device: a synced passkey that can open the wallet
 * (then a PIN for this device) or the recovery phrase.
 */
export function UnlockScreen({ userId, next }: { userId: string; next: string }) {
  const { ctx, error, reload } = useKeyContext(userId);
  const [joinStep, setJoinStep] = useState<"idle" | "pin">("idle");
  const [joinError, setJoinError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const goNext = () => window.location.assign(next);

  useEffect(() => {
    if (ctx?.status.unlocked && joinStep === "idle") goNext();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx, joinStep]);

  if (error) return <p role="alert" className="text-sm text-danger">{error}</p>;
  if (!ctx) return <p className="text-sm text-text-muted">Loading…</p>;
  if (!ctx.status.hasWallet) {
    return (
      <Notice title="You don't have a BitKorra wallet yet">
        <a href="/wallet" className="font-medium text-accent-text hover:underline">Go to Wallet</a> to create one.
      </Notice>
    );
  }

  const newDevice = !ctx.pinUsable && !(ctx.status.device?.current && ctx.status.device.pinDisabled);

  const joinWithPasskey = async () => {
    setPending(true);
    setJoinError(null);
    try {
      const result = await passkeyTry({ userId, intent: "add_device" });
      if (!result.ok) {
        setJoinError(
          result.reason === "no_slot"
            ? "That passkey can't open your wallet on its own. Restore with your recovery phrase instead."
            : "This device didn't give the passkey's secret (PRF), so it can't open your wallet here. Restore with your recovery phrase instead."
        );
        return;
      }
      await joinAsDevice(userId, "passkey");
      setJoinStep("pin");
    } catch (err) {
      setJoinError(err instanceof PasskeyCancelledError ? "The passkey request was cancelled. Try again when you're ready." : errorText(err));
    } finally {
      setPending(false);
    }
  };

  const setDevicePin = async (pin: string) => {
    const info = await keys.deviceInfo(userId);
    if (!info) throw new Error("Start again.");
    await pinTry({ userId, deviceId: info.deviceId, pin, intent: "new_pin" });
    await keys.wipe();
    goNext();
  };

  if (joinStep === "pin") {
    return (
      <Card className="flex flex-col gap-3">
        <h2 className="font-bold text-text">Choose a PIN for this device</h2>
        <NewPinForm submitLabel="Set PIN" intro="Your wallet is open on this device. Choose the PIN you'll use here. It can be the same as on your other devices." onSubmit={setDevicePin} />
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {newDevice ? (
        <Card className="flex flex-col gap-3">
          <h2 className="font-bold text-text">Your BitKorra wallet isn&apos;t on this device yet</h2>
          <p className="text-sm text-text">Open it here with a passkey that syncs to this device, or with your recovery phrase. Then choose a PIN for this device.</p>
          {joinError && (
            <p role="alert" className="text-sm text-danger">
              {joinError}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {ctx.status.passkeyCount > 0 && passkeysSupported() && (
              <Button onClick={() => void joinWithPasskey()} loading={pending} loadingText="Waiting for passkey…">
                <Fingerprint className="h-5 w-5" aria-hidden="true" /> Use a passkey
              </Button>
            )}
            <a href="/wallet/keys/restore" className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-border-control bg-surface px-5 text-sm font-bold text-text hover:bg-surface-raised">
              Restore with recovery phrase
            </a>
          </div>
          <p className="text-xs text-text-muted">Clearing this browser&apos;s data removes the PIN on this device. You can always get back in with a passkey or your recovery phrase.</p>
        </Card>
      ) : ctx.status.device?.pinDisabled ? (
        <PinResetCard userId={userId} canPasskey={ctx.status.passkeyCount > 0 && passkeysSupported()} deviceId={ctx.local?.deviceId ?? null} onDone={goNext} />
      ) : (
        <LockCheck userId={userId} ctx={ctx} intent="unlock" submitLabel="Unlock" onDone={goNext} onReload={reload} />
      )}

      <details className="text-sm text-text">
        <summary className="min-h-tap cursor-pointer py-2 font-medium text-accent-text">Forgot your PIN or lost your phrase?</summary>
        <ul className="flex list-disc flex-col gap-1.5 pl-5">
          <li>
            Forgot the PIN: use a passkey above, or <a href="/wallet/keys/restore" className="font-medium text-accent-text hover:underline">restore with your recovery phrase</a>, then choose a new PIN.
          </li>
          <li>
            Lost the phrase and every device and passkey: nobody can recover the wallet, not even BitKorra support. You can{" "}
            <a href="/wallet/start-over" className="font-medium text-accent-text hover:underline">start over with a new wallet</a> after a 72-hour wait.
          </li>
        </ul>
      </details>
      <NeverAskForKeys />
    </div>
  );
}

/** The PIN on this device was turned off (10 wrong tries): a passkey that can open the wallet lets the person set a new one. */
function PinResetCard({ userId, canPasskey, deviceId, onDone }: { userId: string; canPasskey: boolean; deviceId: string | null; onDone: () => void }) {
  const [step, setStep] = useState<"check" | "pin">("check");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const check = async () => {
    if (!deviceId) return;
    setPending(true);
    setError(null);
    try {
      const result = await passkeyTry({ userId, intent: "change_pin", deviceId });
      if (result.ok) setStep("pin");
      else setError("That passkey can't open your wallet on its own. Restore with your recovery phrase instead.");
    } catch (err) {
      setError(err instanceof PasskeyCancelledError ? "The passkey request was cancelled. Try again when you're ready." : errorText(err));
    } finally {
      setPending(false);
    }
  };

  if (step === "pin" && deviceId) {
    return (
      <Card className="flex flex-col gap-3">
        <h2 className="font-bold text-text">Choose a new PIN</h2>
        <NewPinForm
          submitLabel="Set new PIN"
          onSubmit={async (pin) => {
            await pinTry({ userId, deviceId, pin, intent: "new_pin" });
            await keys.wipe();
            onDone();
          }}
        />
      </Card>
    );
  }
  return (
    <Card className="flex flex-col gap-3">
      <Notice title="The PIN on this device is turned off">It was entered wrong 10 times. Use a passkey or your recovery phrase, then choose a new PIN.</Notice>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {canPasskey && (
          <Button onClick={() => void check()} loading={pending} loadingText="Waiting for passkey…">
            <Fingerprint className="h-5 w-5" aria-hidden="true" /> Use a passkey
          </Button>
        )}
        <a href="/wallet/keys/restore" className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-border-control bg-surface px-5 text-sm font-bold text-text hover:bg-surface-raised">
          Restore with recovery phrase
        </a>
      </div>
    </Card>
  );
}
