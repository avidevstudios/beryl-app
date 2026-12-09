"use client";

import { useId, useState, type FormEvent } from "react";
import { Fingerprint } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Notice } from "@/components/ui/notice";
import { inputClassName } from "@/components/ui/input";
import { NeverAskForKeys } from "@/components/beryva/testnet";
import { NewPinForm } from "@/components/beryva/keys/new-pin-form";
import { NoRecoveryNotice, errorText } from "@/components/beryva/keys/parts";
import { useKeyContext } from "@/components/beryva/keys/lock-check";
import { ApiError } from "@/lib/api-client";
import { keys } from "@/lib/beryva/keys/key-client";
import { addPasskey, joinAsDevice, pinTry } from "@/lib/beryva/keys/flows";
import { passkeysSupported, PasskeyCancelledError } from "@/lib/beryva/keys/webauthn";
import { cn } from "@/lib/utils";

/**
 * Phase I-4: restore the wallet on this device with the recovery phrase
 * (docs/beryva-key-design.md 6.6). The phrase must give the same wallet as
 * the account's: the server checks a proof made from it, so a different
 * phrase is refused and nobody can swap the account's addresses.
 */
export function RestoreFlow({ userId }: { userId: string }) {
  const { ctx, error: loadError } = useKeyContext(userId);
  const [step, setStep] = useState<"phrase" | "pin" | "passkey" | "done">("phrase");
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const fieldId = useId();

  if (loadError) return <p role="alert" className="text-sm text-danger">{loadError}</p>;
  if (!ctx) return <p className="text-sm text-text-muted">Loading…</p>;
  if (!ctx.status.hasWallet) {
    return (
      <Notice title="There's no BitKorra wallet on your account">
        <a href="/wallet" className="font-medium text-accent-text hover:underline">Go to Wallet</a> to create one.
      </Notice>
    );
  }

  const submitPhrase = async (e: FormEvent) => {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      const result = await keys.restoreWallet(text);
      if (!result.ok) {
        setError(
          result.reason === "count"
            ? "Enter all 12 words, in order, with a space between them."
            : result.reason === "unknown_word"
              ? `"${result.word}" isn't a recovery phrase word. Check the spelling.`
              : "Those words don't make a valid recovery phrase. Check each word and the order."
        );
        return;
      }
      setText("");
      setDeviceId(await joinAsDevice(userId, "phrase", result.addresses));
      setStep("pin");
    } catch (err) {
      await keys.wipe().catch(() => undefined);
      setError(err instanceof ApiError && err.code === "phrase_mismatch" ? err.message : errorText(err, "Couldn't restore the wallet. Try again."));
    } finally {
      setPending(false);
    }
  };

  const setPin = async (pin: string) => {
    if (!deviceId) throw new Error("Start again.");
    await pinTry({ userId, deviceId, pin, intent: "new_pin" });
    setStep(passkeysSupported() ? "passkey" : "done");
    if (!passkeysSupported()) await keys.wipe();
  };

  const makePasskey = async () => {
    setPending(true);
    setError(null);
    try {
      await addPasskey(userId);
      await keys.wipe();
      setStep("done");
    } catch (err) {
      setError(err instanceof PasskeyCancelledError ? "No passkey was added. You can add one later in BitKorra security." : errorText(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {step === "phrase" && (
        <Card>
          <form onSubmit={submitPhrase} className="flex flex-col gap-3" noValidate>
          <Notice tone="warning" title="Only type your recovery phrase here, in the BitKorra app">
            BitKorra will never ask for it anywhere else: not by email, chat, phone or on another website. Anyone who does is trying to steal your wallet.
          </Notice>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={fieldId} className="text-sm font-medium text-text">
              Your 12 words, in order
            </label>
            <textarea
              id={fieldId}
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={4}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              data-1p-ignore
              data-lpignore="true"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${fieldId}-error` : undefined}
              className={cn(inputClassName, "h-auto py-2 font-mono")}
            />
            {error && (
              <p id={`${fieldId}-error`} role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
          </div>
          <Button type="submit" className="self-start" loading={pending} loadingText="Checking…" disabled={!text.trim()}>
            Restore wallet
          </Button>
          <NoRecoveryNotice />
          </form>
        </Card>
      )}
      {step === "pin" && (
        <Card className="flex flex-col gap-3">
          <h2 className="font-bold text-text">Choose a PIN for this device</h2>
          <NewPinForm submitLabel="Set PIN" intro="Your wallet is restored on this device. Choose the PIN you'll use here." onSubmit={setPin} />
        </Card>
      )}
      {step === "passkey" && (
        <Card className="flex flex-col gap-3">
          <h2 className="font-bold text-text">Add a passkey on this device?</h2>
          <p className="text-sm text-text">Unlock BitKorra with Face ID, a fingerprint or your screen lock instead of the PIN.</p>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void makePasskey()} loading={pending} loadingText="Waiting for passkey…">
              <Fingerprint className="h-5 w-5" aria-hidden="true" /> Add a passkey
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                void keys.wipe();
                setStep("done");
              }}
            >
              Not now
            </Button>
          </div>
        </Card>
      )}
      {step === "done" && (
        <Card className="flex flex-col gap-3">
          <h2 className="font-bold text-text">Your wallet is restored on this device</h2>
          <p className="text-sm text-text">If you didn&apos;t expect to need your phrase, check BitKorra security for devices you don&apos;t know.</p>
          <a href="/wallet" className="inline-flex h-11 items-center justify-center gap-2 self-start rounded-full bg-accent px-5 text-sm font-bold text-on-accent hover:bg-accent-hover">
            Open my wallet
          </a>
        </Card>
      )}
      <NeverAskForKeys />
    </div>
  );
}
