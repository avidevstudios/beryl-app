"use client";

import { cn } from "@/lib/utils";

interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Accessible name; use `labelledBy` instead when a visible label exists. */
  label?: string;
  labelledBy?: string;
  describedBy?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * Phase D-1: on/off switch (role="switch", Space or Enter toggles, as a
 * native button). 44 x 24 px track inside a 44 px tap area; the off track uses
 * the control border colour so it stays 3:1 against the page.
 */
export function Switch({ checked, onChange, label, labelledBy, describedBy, disabled, className }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "tap-target relative h-6 w-11 shrink-0 rounded-full transition-colors duration-fast disabled:cursor-not-allowed disabled:opacity-50",
        checked ? "bg-accent" : "bg-border-control",
        className
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "absolute top-0.5 h-5 w-5 rounded-full bg-white shadow-raised transition-[left] duration-fast",
          checked ? "left-[22px]" : "left-0.5"
        )}
      />
    </button>
  );
}
