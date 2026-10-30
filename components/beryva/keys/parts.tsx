"use client";

import { forwardRef, useId, useState } from "react";
import { Eye, EyeOff, Lock, LockOpen } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { IconButton } from "@/components/ui/icon-button";
import { inputClassName } from "@/components/ui/input";
import { PIN_LENGTH } from "@/lib/beryva/keys/slots";
import { cn } from "@/lib/utils";

/** Phase I-4: Locked or Unlocked, with an icon and a word (DESIGN_SPEC.md section 9, rule 2). Locked never looks like an error. */
export function LockBadge({ locked }: { locked: boolean }) {
  return (
    <Badge tone="neutral" icon={locked ? <Lock className="h-3.5 w-3.5" aria-hidden="true" /> : <LockOpen className="h-3.5 w-3.5" aria-hidden="true" />}>
      {locked ? "Locked" : "Unlocked"}
    </Badge>
  );
}

/** A 6-digit PIN field: digits only, hidden by default, never autofilled or saved by the browser. */
export const PinField = forwardRef<
  HTMLInputElement,
  { label: string; value: string; onChange: (pin: string) => void; error?: string | null; hint?: string; autoFocus?: boolean; disabled?: boolean }
>(function PinField({ label, value, onChange, error, hint, autoFocus, disabled }, ref) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-text">
        {label}
      </label>
      <div className="flex items-center gap-2">
        <input
          ref={ref}
          id={id}
          type={visible ? "text" : "password"}
          inputMode="numeric"
          autoComplete="off"
          // Password managers must not offer to save the Beryva PIN.
          data-1p-ignore
          data-lpignore="true"
          pattern="[0-9]*"
          maxLength={PIN_LENGTH}
          value={value}
          disabled={disabled}
          autoFocus={autoFocus}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, PIN_LENGTH))}
          className={cn(inputClassName, "max-w-[12rem] font-mono text-lg tracking-[0.5em]")}
        />
        <IconButton
          label={visible ? "Hide PIN" : "Show PIN"}
          icon={visible ? <EyeOff className="h-5 w-5" aria-hidden="true" /> : <Eye className="h-5 w-5" aria-hidden="true" />}
          onClick={() => setVisible((v) => !v)}
        />
      </div>
      {hint && !error && (
        <p id={`${id}-hint`} className="text-xs text-text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
});

/** The recovery phrase grid: 3 columns by 4 rows, numbered, monospace (DESIGN_SPEC.md section 8). */
export function PhraseGrid({ words }: { words: string[] }) {
  return (
    <ol className="grid grid-cols-3 gap-2" aria-label="Your recovery phrase, 12 words in order">
      {words.map((word, i) => (
        <li key={i} className="flex min-h-[44px] min-w-0 items-center gap-1.5 rounded border-hairline border-border bg-surface px-2 sm:gap-2">
          <span className="w-5 shrink-0 text-right text-xs tabular-nums text-text-muted">{i + 1}</span>
          <span className="min-w-0 break-all font-mono text-sm font-medium text-text sm:text-base">{word}</span>
        </li>
      ))}
    </ol>
  );
}

/** Beryva can never recover a lost phrase: said plainly wherever the phrase appears. */
export function NoRecoveryNotice() {
  return (
    <p className="text-sm text-text">
      BitKorra never sees or stores your recovery phrase, and <strong>nobody can recover it for you</strong>, not even BitKorra support. If you lose it and every
      device and passkey, the wallet and its funds are gone.
    </p>
  );
}

export function errorText(err: unknown, fallback = "That didn't work. Try again."): string {
  return err instanceof Error && err.message ? err.message : fallback;
}
