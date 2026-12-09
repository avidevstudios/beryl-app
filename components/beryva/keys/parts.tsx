"use client";

import { forwardRef, useId, useState, type ReactNode } from "react";
import { Delete, Eye, EyeOff, Lock, LockOpen } from "lucide-react";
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

/**
 * A 6-digit PIN field: digits only, hidden by default, never autofilled or saved by the browser.
 * Phase UI: `pad` draws the Unlock design: six dots and a round number pad. The
 * labelled input stays (keyboards, screen readers and password-manager rules
 * use it); the pad only types into it. `padExtra` fills the pad's bottom-left key.
 */
export const PinField = forwardRef<
  HTMLInputElement,
  {
    label: string;
    value: string;
    onChange: (pin: string) => void;
    error?: string | null;
    hint?: string;
    autoFocus?: boolean;
    disabled?: boolean;
    pad?: boolean;
    padExtra?: ReactNode;
  }
>(function PinField({ label, value, onChange, error, hint, autoFocus, disabled, pad = false, padExtra }, ref) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  const input = (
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
      className={cn(
        inputClassName,
        pad
          ? "mx-auto mt-3 h-11 max-w-[14rem] text-center font-mono text-lg tracking-[0.5em]"
          : "max-w-[14rem] text-center font-mono text-lg tracking-[0.5em]"
      )}
    />
  );
  const press = (digit: string) => {
    if (disabled || value.length >= PIN_LENGTH) return;
    onChange(value + digit);
  };
  const key = "h-16 rounded-full border border-border bg-surface text-2xl font-semibold text-text transition-colors duration-fast hover:bg-surface-raised disabled:opacity-50";
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className={cn(pad ? "text-center text-sm text-text-2" : "text-[13px] text-text-2")}>
        {label}
      </label>
      {pad ? (
        <>
          <div className="mt-2 flex justify-center gap-3.5" aria-hidden="true">
            {Array.from({ length: PIN_LENGTH }, (_, i) => (
              <span key={i} className={cn("h-3.5 w-3.5 rounded-full", i < value.length ? "bg-accent" : "border-2 border-[#3a5560]")} />
            ))}
          </div>
          {input}
        </>
      ) : (
        <div className="flex items-center gap-2">
          {input}
          <IconButton
            label={visible ? "Hide PIN" : "Show PIN"}
            icon={visible ? <EyeOff className="h-5 w-5" aria-hidden="true" /> : <Eye className="h-5 w-5" aria-hidden="true" />}
            onClick={() => setVisible((v) => !v)}
          />
        </div>
      )}
      {hint && !error && (
        <p id={`${id}-hint`} className={cn("text-xs text-text-muted", pad && "text-center")}>
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className={cn("text-sm text-danger", pad && "text-center")}>
          {error}
        </p>
      )}
      {pad && (
        <div className="mt-4 grid grid-cols-3 gap-3.5 px-3" role="group" aria-label="Number pad">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
            <button key={d} type="button" className={key} disabled={disabled} onClick={() => press(d)}>
              {d}
            </button>
          ))}
          <div className="flex h-16 items-center justify-center">{padExtra}</div>
          <button type="button" className={key} disabled={disabled} onClick={() => press("0")}>
            0
          </button>
          <button
            type="button"
            aria-label="Delete the last digit"
            disabled={disabled || value.length === 0}
            onClick={() => onChange(value.slice(0, -1))}
            className="flex h-16 items-center justify-center rounded-full text-light hover:bg-surface disabled:opacity-40"
          >
            <Delete className="h-6 w-6" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
});

/** The recovery phrase grid: 3 columns by 4 rows, numbered (Setup design). */
export function PhraseGrid({ words }: { words: string[] }) {
  return (
    <ol className="grid grid-cols-3 gap-2" aria-label="Your recovery phrase, 12 words in order">
      {words.map((word, i) => (
        <li key={i} className="flex min-h-[44px] min-w-0 items-center gap-2 rounded-[12px] border border-line/[0.14] bg-bg px-2.5">
          <span className="w-4 shrink-0 text-[11px] tabular-nums text-text-muted">{i + 1}</span>
          <span className="min-w-0 break-all text-sm font-medium text-text">{word}</span>
        </li>
      ))}
    </ol>
  );
}

/** Beryva can never recover a lost phrase: said plainly wherever the phrase appears. */
export function NoRecoveryNotice() {
  return (
    <p className="text-sm leading-relaxed text-text-2">
      BitKorra never sees or stores your recovery phrase, and <strong>nobody can recover it for you</strong>, not even BitKorra support. If you lose it and every
      device and passkey, the wallet and its funds are gone.
    </p>
  );
}

export function errorText(err: unknown, fallback = "That didn't work. Try again."): string {
  return err instanceof Error && err.message ? err.message : fallback;
}
