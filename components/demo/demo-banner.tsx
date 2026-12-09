"use client";

import { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { useCurrentUser } from "@/hooks/use-current-user";
import { api } from "@/lib/api-client";
import { APP_BRAND, viaHandoff } from "@/lib/brand";

/** "about 23 hours" / "about 40 minutes", never negative. */
export function timeLeftText(expiresAt: string, now = Date.now()): string {
  const ms = Math.max(0, new Date(expiresAt).getTime() - now);
  const hours = Math.floor(ms / 3_600_000);
  if (hours >= 1) return `about ${hours} hour${hours === 1 ? "" : "s"}`;
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  return `about ${minutes} minute${minutes === 1 ? "" : "s"}`;
}

/**
 * Phase DEMO: on every page of a demo account, in both apps. Says plainly
 * that it's a demo, when it's deleted, and that the coins are test coins;
 * opens the other app as the same demo account; and offers the way out.
 * Phase UI: the amber caution note from the designs, flat (it sits over money screens too).
 */
export function DemoBanner() {
  const me = useCurrentUser();
  const [leaving, setLeaving] = useState(false);
  const demo = me.data?.user.demo;
  if (!demo) return null;

  const other = APP_BRAND === "beryl" ? { label: "Open BitKorra, the wallet", path: "/wallet" } : { label: "Open Beryl, the chats", path: "/chat" };
  const leave = async () => {
    setLeaving(true);
    await api.post("/api/auth/logout").catch(() => undefined);
    window.location.assign("/login");
  };

  return (
    <div role="region" aria-label="Demo account" className="mx-4 mt-3 rounded-md border border-warning/30 bg-warning/8 px-3.5 py-1.5 text-xs leading-relaxed text-[#ffdca6] lg:mx-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <p>
          <span className="font-semibold text-warning">Demo account.</span> It&apos;s deleted in {timeLeftText(demo.expiresAt)}. Test coins only, and nobody outside the
          demo can see it.
        </p>
        <a href={viaHandoff(other.path)} className="inline-flex min-h-tap items-center gap-1 font-semibold text-accent-text hover:text-accent-hover">
          {other.label} <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
        </a>
        <button type="button" onClick={() => void leave()} disabled={leaving} className="min-h-tap text-text-2 underline hover:text-text">
          {leaving ? "Leaving…" : "Leave and make your own account"}
        </button>
      </div>
    </div>
  );
}
