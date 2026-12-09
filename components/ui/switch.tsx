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
 * Phase UI: on/off switch (role="switch", Space or Enter toggles, as a native
 * button). 44 x 26 px track inside a 44 px tap area: teal with a dark knob on,
 * grey-blue with a muted knob off (README "Toggles", NewPost design).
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
        "tap-target relative h-[26px] w-11 shrink-0 rounded-full transition-colors duration-fast disabled:cursor-not-allowed disabled:opacity-50",
        checked ? "bg-accent" : "bg-[#2a3c44]",
        className
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "absolute top-[3px] h-5 w-5 rounded-full transition-[left] duration-fast",
          checked ? "left-[21px] bg-on-accent" : "left-[3px] bg-text-muted"
        )}
      />
    </button>
  );
}
