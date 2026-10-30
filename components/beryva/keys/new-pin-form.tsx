"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { PinField } from "@/components/beryva/keys/parts";
import { pinProblem, PIN_LENGTH, type PinProblem } from "@/lib/beryva/keys/slots";

const PROBLEMS: Record<PinProblem, string> = {
  length: `Use exactly ${PIN_LENGTH} digits.`,
  digits: "Use digits only.",
  repeated: "Don't use the same digit six times. Pick a PIN that's harder to guess.",
  sequence: "Don't use a run like 123456. Pick a PIN that's harder to guess.",
  common: "That PIN is one of the most common. Pick one that's harder to guess.",
};

/** Phase I-4: choose a 6-digit Beryva PIN, typed twice. Weak PINs are refused (docs/beryva-key-design.md 4.3). */
export function NewPinForm({ submitLabel, onSubmit, intro }: { submitLabel: string; onSubmit: (pin: string) => Promise<void>; intro?: string }) {
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [againError, setAgainError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const problem = pinProblem(pin);
    setError(problem ? PROBLEMS[problem] : null);
    setAgainError(!problem && pin !== again ? "The two PINs don't match." : null);
    if (problem || pin !== again) {
      setPin("");
      setAgain("");
      return;
    }
    setPending(true);
    try {
      await onSubmit(pin);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "Couldn't set the PIN. Try again.");
    } finally {
      setPending(false);
      setPin("");
      setAgain("");
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
      {intro && <p className="text-sm text-text">{intro}</p>}
      <PinField label={`Choose a ${PIN_LENGTH}-digit PIN`} value={pin} onChange={setPin} error={error} hint="Not your phone's PIN or a date. It's only for BitKorra." autoFocus disabled={pending} />
      <PinField label="Type it again" value={again} onChange={setAgain} error={againError} disabled={pending} />
      <Button type="submit" className="self-start" loading={pending} loadingText="Setting PIN…">
        {submitLabel}
      </Button>
    </form>
  );
}
