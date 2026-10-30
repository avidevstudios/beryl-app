"use client";

import { useState } from "react";
import { HandCoins } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PaySheet } from "@/components/beryva/creator/pay-sheet";
import type { TipTargetType } from "@/lib/beryva/creator/reference";
import { cn } from "@/lib/utils";

/**
 * Phase W-2: "Tip" on Channels posts (the action rail), Community posts and
 * profiles. Only shown when Beryva is on (the caller passes `enabled`).
 */
export function TipButton({ target, name, variant = "inline", className }: { target: { type: TipTargetType; id: string }; name: string; variant?: "rail" | "inline" | "button"; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {variant === "rail" ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={`Tip ${name}`}
          aria-haspopup="dialog"
          className={cn("flex min-h-tap min-w-tap flex-col items-center justify-center gap-0.5 rounded-lg text-xs font-medium [text-shadow:0_1px_2px_rgb(0_0_0/0.6)] hover:bg-white/10", className)}
        >
          <HandCoins className="h-7 w-7" aria-hidden="true" />
          <span>Tip</span>
        </button>
      ) : variant === "button" ? (
        <Button variant="secondary" size="sm" onClick={() => setOpen(true)} aria-haspopup="dialog" className={className}>
          <HandCoins className="h-4 w-4" aria-hidden="true" /> Tip
        </Button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={`Tip ${name}`}
          aria-haspopup="dialog"
          className={cn("tap-target inline-flex items-center gap-1 rounded px-1 text-sm text-text-muted hover:text-text", className)}
        >
          <HandCoins className="h-4 w-4" aria-hidden="true" />
          <span>Tip</span>
        </button>
      )}
      {open && <PaySheet target={target} mode="tip" onClose={() => setOpen(false)} />}
    </>
  );
}
