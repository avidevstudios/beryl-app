"use client";

import { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { buttonVariants } from "@/components/ui/button";
import { useCurrentUser } from "@/hooks/use-current-user";
import { api } from "@/lib/api-client";
import { APP_BRAND, viaHandoff } from "@/lib/brand";
import { cn } from "@/lib/utils";

/** "about 23 hours" / "about 40 minutes", never negative. */
export function timeLeftText(expiresAt: string, now = Date.now()): string {
  const ms = Math.max(0, new Date(expiresAt).getTime() - now);
  const hours = Math.floor(ms / 3_600_000);
  if (hours >= 1) return `about ${hours} hour${hours === 1 ? "" : "s"}`;
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  return `about ${minutes} minute${minutes === 1 ? "" : "s"}`;
}

/**
 * Phase DEMO: tells a demo account, in both apps, that it's a demo, when
 * it's deleted and that the coins are test coins; opens the other app as
 * the same demo account; and offers the way out.
 * Phase UI (banner clean-up): a small "Demo" pill right next to the avatar in
 * the top bar on every screen (and beside it in the side menu from 1024 px). Tapping it opens a bottom
 * sheet with the same text and the same two actions. Nothing for real accounts.
 */
export function DemoPill({ className }: { className?: string }) {
  const me = useCurrentUser();
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  // Only a demo account has demo details; anything else (signed out, still loading) shows nothing.
  const demo = me.data?.user?.demo;
  if (!demo) return null;

  const other = APP_BRAND === "beryl" ? { label: "Open BitKorra", path: "/wallet" } : { label: "Open Beryl", path: "/chat" };
  const leave = async () => {
    setLeaving(true);
    await api.post("/api/auth/logout").catch(() => undefined);
    window.location.assign("/login");
  };

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Demo account: details"
        onClick={() => setOpen(true)}
        className={cn(
          "tap-target inline-flex h-7 shrink-0 items-center rounded-full border border-accent/30 bg-accent/12 px-2.5 text-xs font-bold text-accent-text transition-colors duration-fast hover:bg-accent/20",
          className
        )}
      >
        Demo
      </button>
      {open && (
        <Dialog title="Demo" onClose={() => setOpen(false)}>
          <div role="region" aria-label="Demo account" className="flex flex-col gap-4">
            <p className="text-sm leading-relaxed text-text-2">
              Demo account, deleted in {timeLeftText(demo.expiresAt)}. Test coins only, and nobody outside the demo can see it.
            </p>
            <a href={viaHandoff(other.path)} className={cn(buttonVariants({ variant: "primary", size: "lg" }), "w-full")}>
              {other.label} <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            </a>
            <button type="button" onClick={() => void leave()} disabled={leaving} className={cn(buttonVariants({ variant: "secondary", size: "lg" }), "w-full")}>
              {leaving ? "Leaving…" : "Leave and make your own account"}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
