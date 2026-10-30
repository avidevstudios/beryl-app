"use client";

import { useState } from "react";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PaySheet } from "@/components/beryva/creator/pay-sheet";
import type { PaidPostInfo } from "@/types/api";
import type { PaidPostType } from "@/lib/beryva/creator/reference";
import { cn } from "@/lib/utils";

/**
 * Phase W-2: over a paid post's blurred preview: "Unlock for X". The creator
 * sees their own post (it's unlocked for them) and, while it's registering,
 * a note instead. Nothing here is the media itself: the server never sends
 * a locked post's media links.
 */
export function LockedOverlay({ paid, target, className }: { paid: PaidPostInfo; target: { type: PaidPostType; id: string }; className?: string }) {
  const [open, setOpen] = useState(false);
  if (paid.unlocked) return null;
  const forSale = paid.status === "active" && paid.open;
  return (
    <div className={cn("absolute inset-0 z-[1] flex flex-col items-center justify-center gap-3 bg-black/35 p-4 text-center text-white", className)}>
      <Lock className="h-8 w-8" aria-hidden="true" />
      <p className="text-sm font-medium [text-shadow:0_1px_2px_rgb(0_0_0/0.6)]">{forSale ? "Paid post" : paid.status === "active" ? "Sales are closed" : "Not on sale yet"}</p>
      {forSale && (
        <Button
          size="md"
          onClick={(e) => {
            e.stopPropagation();
            setOpen(true);
          }}
          aria-haspopup="dialog"
        >
          Unlock for {paid.priceText}
        </Button>
      )}
      <p className="text-xs text-white/85 [text-shadow:0_1px_2px_rgb(0_0_0/0.6)]">{paid.chainLabel}, test network</p>
      {open && <PaySheet target={target} mode="purchase" paid={paid} onClose={() => setOpen(false)} />}
    </div>
  );
}

/** For the creator: the state of their paid post (registering, not on sale, closed). */
export function OwnPaidBadge({ paid, className }: { paid: PaidPostInfo; className?: string }) {
  if (!paid.isCreator) return null;
  const text =
    paid.status === "registering"
      ? `Paid post, registering on ${paid.chainLabel}…`
      : paid.status === "failed"
        ? "Paid post, not registered yet. Use Make this a paid post in its menu to try again."
        : `Paid post, ${paid.priceText}${paid.open ? "" : ", sales closed"}`;
  return <p className={cn("text-xs text-text-muted", className)}>{text}</p>;
}
