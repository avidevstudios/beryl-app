"use client";

import { useEffect, useId, useState } from "react";
import { Eye, Fingerprint, KeyRound } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui/card";
import { Notice } from "@/components/ui/notice";
import { NeverAskForKeys } from "@/components/beryva/testnet";
import { NewPinForm } from "@/components/beryva/keys/new-pin-form";
import { NoRecoveryNotice, PhraseGrid, errorText } from "@/components/beryva/keys/parts";
import { useKeyContext } from "@/components/beryva/keys/lock-check";
import { keys } from "@/lib/beryva/keys/key-client";
import { addPasskey, finishSetup, pinTry, startSetupDevice } from "@/lib/beryva/keys/flows";
import { makeWordCheck, type WordCheckQuestion } from "@/lib/beryva/keys/phrase";
import { passkeysSupported, PasskeyCancelledError } from "@/lib/beryva/keys/webauthn";

/**
 * Phase I-4: "Create your Beryva wallet" (docs/beryva-key-design.md 6.1).
 * The phrase is made in the key worker, shown once behind "Reveal", then
 * checked with 3 words. The person sets a PIN for this device, the server
 * stores the public addresses, and a passkey is offered last.
 */
type Step = "intro" | "phrase" | "check" | "pin" | "passkey" | "done";

export function SetupFlow({ userId }: { userId: string }) {
  const { ctx, error: loadError } = useKeyContext(userId);
  const [step, setStep] = useState<Step>("intro");
  const [words, setWords] = useState<string[] | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [check, setCheck] = useState<WordCheckQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [checkError, setCheckError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [passkeyResult, setPasskeyResult] = useState<string | null>(null);
  const formId = useId();

  // The words leave the screen (and React state) as soon as the phrase steps are over.
  useEffect(() => {
    if ((step === "pin" || step === "passkey" || step === "done") && words) setWords(null);
  }, [step, words]);

  if (loadError) return <p role="alert" className="text-sm text-danger">{loadError}</p>;
  if (!ctx) return <p className="text-sm text-text-muted">Loading…</p>;
  const replacing = ctx.status.hasWallet && ctx.status.startOver?.ready;
  if (!ctx.status.opened) {
    return (
      <Notice title="Open BitKorra first">
        <a href="/wallet" className="font-medium text-accent-text hover:underline">Go to Wallet</a> and agree to the test network notice.
      </Notice>
    );
  }
  if (ctx.status.hasWallet && !replacing && step !== "passkey" && step !== "done") {
    return (
      <Notice title="You already have a BitKorra wallet">
        <a href="/wallet" className="font-medium text-accent-text hover:underline">Go to your wallet</a>, or restore it on this device with your recovery phrase.
      </Notice>
    );
  }

  const begin = async () => {
    setPending(true);
    setError(null);
    try {
      const created = await keys.createWallet();
      setWords(created.words);
      setDeviceId(await startSetupDevice(userId));
      setRevealed(false);
      setStep("phrase");
    } catch (err) {
      setError(errorText(err, "Couldn't create the wallet. Try again."));
    } finally {
      setPending(false);
    }
  };

  const toCheck = () => {
    if (!words) return;
    setCheck(makeWordCheck(words));
    setAnswers({});
    setCheckError(null);
    setStep("check");
  };

  const submitCheck = () => {
    if (!words) return;
    const right = check.every((q) => answers[q.position] === words[q.position - 1]);
    if (!right) {
      setCheckError("That's not right. Look at your phrase again, then try the check again.");
      return;
    }
    setStep("pin");
  };

  const setPin = async (pin: string) => {
    if (!deviceId) throw new Error("Start again.");
    await pinTry({ userId, deviceId, pin, intent: "new_pin", staged: true, proof: false });
    await finishSetup(userId, deviceId);
    setStep(passkeysSupported() ? "passkey" : "done");
  };

  const makePasskey = async () => {
    setPending(true);
    setError(null);
    try {
      const result = await addPasskey(userId);
      setPasskeyResult(
        result.canOpenWallet
          ? "Passkey added. You can unlock BitKorra with it, and use it to open your wallet on a new device."
          : "Passkey added. It can unlock BitKorra on this device. This device can't use it to open the wallet on its own, so keep your PIN."
      );
      await keys.wipe();
      setStep("done");
    } catch (err) {
      setError(err instanceof PasskeyCancelledError ? "No passkey was added. You can add one later in BitKorra security." : errorText(err));
    } finally {
      setPending(false);
    }
  };

  const skipPasskey = async () => {
    await keys.wipe().catch(() => undefined);
    setStep("done");
  };

  const stepNo = step === "intro" ? 1 : step === "phrase" || step === "check" ? 2 : 3;
  const stepName = stepNo === 1 ? "Getting ready" : stepNo === 2 ? "Recovery phrase" : step === "done" ? "Done" : "PIN and passkey";
  return (
    <div className="flex flex-col gap-4">
      {/* Phase UI: the Setup design's three-part progress line. */}
      <div>
        <div className="flex gap-1.5" aria-hidden="true">
          {[1, 2, 3].map((n) => (
            <span key={n} className={cn("h-1 flex-1 rounded-sm", n <= stepNo ? "bg-accent" : "bg-[#2a3c44]")} />
          ))}
        </div>
        <p className="mt-2 text-xs text-text-muted">
          Step {stepNo} of 3 · {stepName}
        </p>
      </div>
      {step === "intro" && (
        <Card className="flex flex-col gap-3">
          {replacing && (
            <Notice tone="warning" title="This replaces your old wallet">
              The 72-hour wait is over. Your new wallet gets new addresses. The old wallet&apos;s funds stay at its old addresses.
            </Notice>
          )}
          <p className="text-sm text-text">Your BitKorra wallet holds test ETH and USDC on Sepolia, SOL on Solana devnet and BTC on Bitcoin signet. Only you hold its keys.</p>
          <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-sm text-text">
            <li>You&apos;ll get a recovery phrase: 12 words. Write them on paper.</li>
            <li>You&apos;ll confirm 3 of the words.</li>
            <li>You&apos;ll choose a 6-digit PIN for this device, and can add a passkey.</li>
          </ol>
          <NoRecoveryNotice />
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <Button size="lg" onClick={() => void begin()} loading={pending} loadingText="Creating…" className="w-full">
            <KeyRound className="h-5 w-5" aria-hidden="true" /> Create my wallet
          </Button>
        </Card>
      )}

      {step === "phrase" && words && (
        <section className="flex flex-col" aria-labelledby={`${formId}-phrase`}>
          <h2 id={`${formId}-phrase`} className="text-[22px] font-extrabold text-text">
            Your recovery phrase
          </h2>
          <p className="mt-2 text-sm leading-normal text-text-2">
            Write these 12 words on paper, in order. They are the only way back into your wallet if you lose this device. Don&apos;t take a screenshot, don&apos;t
            store them in a notes app or email, and never type them anywhere except BitKorra&apos;s own restore screen.
          </p>
          <div className="mt-4 rounded-card border border-border bg-surface p-3.5">
            {revealed ? (
              <PhraseGrid words={words} />
            ) : (
              <button
                type="button"
                onClick={() => setRevealed(true)}
                className="flex h-52 w-full flex-col items-center justify-center gap-2.5 rounded-md border border-dashed border-line/25 bg-bg text-sm font-semibold text-light hover:bg-bg-deep"
              >
                <Eye className="h-6 w-6 text-accent" aria-hidden="true" />
                Reveal recovery phrase
                <span className="text-xs font-normal text-text-muted">Make sure nobody is watching</span>
              </button>
            )}
          </div>
          <Notice tone="warning" className="mt-3.5" title="Anyone with these words can take everything in the wallet">
            <NoRecoveryNotice />
          </Notice>
          <Button size="lg" onClick={toCheck} disabled={!revealed} className="mt-6 w-full">
            I&apos;ve written it down
          </Button>
        </section>
      )}

      {step === "check" && words && (
        <Card as="section" aria-labelledby={`${formId}-check`} className="flex flex-col gap-4">
          <h2 id={`${formId}-check`} className="text-section text-text">
            Check your phrase
          </h2>
          <p className="text-sm text-text">Pick each word from what you wrote down.</p>
          {check.map((q) => (
            <fieldset key={q.position} className="flex flex-col gap-2">
              <legend className="text-sm font-medium text-text">Word #{q.position}</legend>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {q.choices.map((choice) => (
                  <label
                    key={choice}
                    className="flex min-h-tap cursor-pointer items-center gap-2 rounded-full border border-line/[0.16] bg-surface px-3.5 text-sm font-medium text-text has-[:checked]:border-accent has-[:checked]:bg-accent/12"
                  >
                    <input
                      type="radio"
                      name={`word-${q.position}`}
                      value={choice}
                      checked={answers[q.position] === choice}
                      onChange={() => setAnswers((a) => ({ ...a, [q.position]: choice }))}
                      className="h-4 w-4 accent-[#00F0D0]"
                    />
                    {choice}
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          {checkError && (
            <p role="alert" className="text-sm text-danger">
              {checkError}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button onClick={submitCheck} disabled={check.some((q) => !answers[q.position])}>
              Check words
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setRevealed(true);
                setStep("phrase");
              }}
            >
              Show the phrase again
            </Button>
          </div>
        </Card>
      )}

      {step === "pin" && (
        <Card className="flex flex-col gap-3">
          <h2 className="text-section text-text">Choose your BitKorra PIN</h2>
          <NewPinForm
            submitLabel="Set PIN and create wallet"
            intro="You'll enter this PIN to open BitKorra on this device. After 10 wrong tries it stops working here, and you'd need a passkey or your recovery phrase."
            onSubmit={setPin}
          />
        </Card>
      )}

      {step === "passkey" && (
        <Card className="flex flex-col gap-3">
          <h2 className="text-section text-text">Add a passkey</h2>
          <p className="text-sm text-text">
            Unlock BitKorra with Face ID, a fingerprint or your screen lock instead of the PIN. A passkey that syncs (iCloud Keychain, Google Password Manager) can also
            open your wallet on a new phone or computer.
          </p>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void makePasskey()} loading={pending} loadingText="Waiting for passkey…">
              <Fingerprint className="h-5 w-5" aria-hidden="true" /> Add a passkey
            </Button>
            <Button variant="ghost" onClick={() => void skipPasskey()} disabled={pending}>
              Not now
            </Button>
          </div>
        </Card>
      )}

      {step === "done" && (
        <Card className="flex flex-col gap-3">
          <h2 className="text-section text-text">Your BitKorra wallet is ready</h2>
          {passkeyResult && <p className="text-sm text-text">{passkeyResult}</p>}
          <p className="text-sm text-text">Keep the paper with your 12 words somewhere safe. You can see the phrase again in BitKorra security after a PIN or passkey check.</p>
          <a href="/wallet" className={buttonVariants({ size: "lg", className: "w-full" })}>
            Open my wallet
          </a>
        </Card>
      )}
      <NeverAskForKeys />
    </div>
  );
}
