"use client";

import { useState } from "react";
import { Eye, Fingerprint } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Notice } from "@/components/ui/notice";
import { NeverAskForKeys } from "@/components/beryva/testnet";
import { LockCheck, useKeyContext } from "@/components/beryva/keys/lock-check";
import { NewPinForm } from "@/components/beryva/keys/new-pin-form";
import { NoRecoveryNotice, PhraseGrid, errorText } from "@/components/beryva/keys/parts";
import { keys } from "@/lib/beryva/keys/key-client";
import { addPasskey, pinTry } from "@/lib/beryva/keys/flows";
import { enablePasskeyGate } from "@/lib/beryva/keys/send-flows";
import { passkeysSupported, PasskeyCancelledError } from "@/lib/beryva/keys/webauthn";

/**
 * Phase I-4: the key pages that need a fresh lock check first: show the
 * recovery phrase (with a security alert every time), change the PIN, and
 * add a passkey.
 */
function Loading({ error }: { error: string | null }) {
  return error ? <p role="alert" className="text-sm text-danger">{error}</p> : <p className="text-sm text-text-muted">Loading…</p>;
}

function NoWallet() {
  return (
    <Notice title="You don't have a BitKorra wallet yet">
      <a href="/wallet" className="font-medium text-accent-text hover:underline">Go to Wallet</a> to create one.
    </Notice>
  );
}

const backToSecurity = (
  <a href="/wallet/security" className="inline-flex h-11 items-center justify-center gap-2 self-start rounded-full border border-border-control bg-surface px-5 text-sm font-bold text-text hover:bg-surface-raised">
    Back to BitKorra security
  </a>
);

export function ShowPhraseFlow({ userId }: { userId: string }) {
  const { ctx, error, reload } = useKeyContext(userId);
  const [words, setWords] = useState<string[] | null>(null);
  const [revealed, setRevealed] = useState(false);
  if (!ctx) return <Loading error={error} />;
  if (!ctx.status.hasWallet) return <NoWallet />;

  if (!words) {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-sm text-text">Enter your PIN or use a passkey to see your recovery phrase. You&apos;ll get a security alert in the app and by email.</p>
        <LockCheck
          userId={userId}
          ctx={ctx}
          intent="show_phrase"
          submitLabel="Show phrase"
          onReload={reload}
          onDone={async () => {
            const result = await keys.words();
            await keys.wipe();
            setWords(result.words);
          }}
        />
      </div>
    );
  }
  return (
    <Card className="flex flex-col gap-3">
      <Notice tone="warning" title="Make sure nobody can see your screen">
        Anyone with these words can take everything in the wallet. Don&apos;t take a screenshot or store them online.
      </Notice>
      {revealed ? (
        <PhraseGrid words={words} />
      ) : (
        <Button variant="secondary" onClick={() => setRevealed(true)} className="self-start">
          <Eye className="h-5 w-5" aria-hidden="true" /> Reveal recovery phrase
        </Button>
      )}
      <NoRecoveryNotice />
      <Button
        onClick={() => {
          setWords(null);
          window.location.assign("/wallet/security");
        }}
        className="self-start"
      >
        Done
      </Button>
      <NeverAskForKeys />
    </Card>
  );
}

export function ChangePinFlow({ userId }: { userId: string }) {
  const { ctx, error, reload } = useKeyContext(userId);
  const [step, setStep] = useState<"check" | "pin" | "done">("check");
  if (!ctx) return <Loading error={error} />;
  if (!ctx.status.hasWallet) return <NoWallet />;
  const deviceId = ctx.local?.deviceId;
  if (!deviceId || !ctx.status.device?.current) {
    return (
      <Notice title="Your PIN isn't on this device">
        A PIN belongs to one device. <a href="/wallet/keys/unlock" className="font-medium text-accent-text hover:underline">Set up this device</a> first.
      </Notice>
    );
  }
  if (step === "done") {
    return (
      <Card className="flex flex-col gap-3">
        <h2 className="font-bold text-text">PIN changed on this device</h2>
        <p className="text-sm text-text">Your other devices keep their own PINs.</p>
        {backToSecurity}
      </Card>
    );
  }
  if (step === "pin") {
    return (
      <Card className="flex flex-col gap-3">
        <NewPinForm
          submitLabel="Change PIN"
          intro="Choose the new PIN for this device."
          onSubmit={async (pin) => {
            await pinTry({ userId, deviceId, pin, intent: "new_pin" });
            await keys.wipe();
            setStep("done");
          }}
        />
      </Card>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-text">First enter your current PIN, or use a passkey.</p>
      <LockCheck userId={userId} ctx={ctx} intent="change_pin" submitLabel="Continue" onReload={reload} onDone={() => setStep("pin")} />
    </div>
  );
}

export function AddPasskeyFlow({ userId }: { userId: string }) {
  const { ctx, error, reload } = useKeyContext(userId);
  const [step, setStep] = useState<"check" | "add" | "done">("check");
  const [result, setResult] = useState<string | null>(null);
  const [addError, setAddError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  if (!ctx) return <Loading error={error} />;
  if (!ctx.status.hasWallet) return <NoWallet />;
  if (!passkeysSupported()) {
    return <Notice title="This browser can't make passkeys">Try a recent version of Chrome, Edge, Safari or Firefox, or another device.</Notice>;
  }
  const add = async () => {
    setPending(true);
    setAddError(null);
    try {
      const r = await addPasskey(userId);
      // Phase I-5: a passkey without PRF can still confirm sends on this device, through the gate slot.
      let gate = false;
      if (!r.canOpenWallet && ctx.local) {
        gate = await enablePasskeyGate(userId, ctx.local.deviceId).then(
          () => true,
          () => false
        );
      }
      await keys.wipe();
      setResult(
        r.canOpenWallet
          ? "Passkey added. You can unlock BitKorra and confirm sends with it, and use it to open your wallet on a new device."
          : gate
            ? "Passkey added. It can unlock BitKorra and confirm sends on this device. On a new device you'll still need your phrase, so keep your PIN too."
            : "Passkey added. It can unlock BitKorra, but this device can't use it to open the wallet on its own, so keep your PIN."
      );
      setStep("done");
    } catch (err) {
      setAddError(err instanceof PasskeyCancelledError ? "No passkey was added. Try again when you're ready." : errorText(err));
    } finally {
      setPending(false);
    }
  };
  if (step === "done") {
    return (
      <Card className="flex flex-col gap-3">
        <h2 className="font-bold text-text">Passkey added</h2>
        <p className="text-sm text-text">{result}</p>
        {backToSecurity}
      </Card>
    );
  }
  if (step === "add") {
    return (
      <Card className="flex flex-col gap-3">
        <p className="text-sm text-text">Your device will ask for Face ID, a fingerprint or your screen lock.</p>
        {addError && (
          <p role="alert" className="text-sm text-danger">
            {addError}
          </p>
        )}
        <Button onClick={() => void add()} loading={pending} loadingText="Waiting for passkey…" className="self-start">
          <Fingerprint className="h-5 w-5" aria-hidden="true" /> Add a passkey
        </Button>
      </Card>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-text">First enter your PIN, or use a passkey you already have.</p>
      <LockCheck userId={userId} ctx={ctx} intent="add_passkey" submitLabel="Continue" onReload={reload} onDone={() => setStep("add")} />
    </div>
  );
}

/**
 * Phase I-5: let a passkey without PRF confirm sends on this device (the
 * passkey gate, docs/beryva-key-design.md 4.2). A PIN check first: the
 * gate slot is sealed from the opened wallet, with a security alert.
 */
export function PasskeyGateFlow({ userId }: { userId: string }) {
  const { ctx, error, reload } = useKeyContext(userId);
  const [done, setDone] = useState(false);
  const [gateError, setGateError] = useState<string | null>(null);
  if (!ctx) return <Loading error={error} />;
  if (!ctx.status.hasWallet) return <NoWallet />;
  if (!ctx.local || !ctx.status.device?.current) {
    return (
      <Notice title="This device isn't set up for your BitKorra wallet">
        <a href="/wallet/keys/unlock" className="font-medium text-accent-text hover:underline">Set up this device</a> first.
      </Notice>
    );
  }
  if (done) {
    return (
      <Card className="flex flex-col gap-3">
        <h2 className="font-bold text-text">Passkey sends are on for this device</h2>
        <p className="text-sm text-text">When you send, choose &quot;Use a passkey&quot; and confirm with Face ID, a fingerprint or your screen lock.</p>
        {backToSecurity}
      </Card>
    );
  }
  const deviceId = ctx.local.deviceId;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-text">
        Enter your PIN to turn it on. Your passkey then confirms sends on this device only. You&apos;ll get a security alert in the app and by email.
      </p>
      {gateError && (
        <p role="alert" className="text-sm text-danger">
          {gateError}
        </p>
      )}
      <LockCheck
        userId={userId}
        ctx={{ ...ctx, status: { ...ctx.status, passkeyCount: 0 } }}
        intent="add_passkey"
        submitLabel="Turn on"
        onReload={reload}
        onDone={async () => {
          try {
            await enablePasskeyGate(userId, deviceId);
            setDone(true);
          } catch (err) {
            setGateError(errorText(err, "Couldn't turn it on. Try again."));
          } finally {
            await keys.wipe().catch(() => undefined);
          }
        }}
      />
    </div>
  );
}
