"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ChevronLeft } from "lucide-react";
import { TestnetBadge } from "@/components/beryva/testnet";
import { LockBadge } from "@/components/beryva/keys/parts";
import { stopKeyWorker } from "@/lib/beryva/keys/key-client";
import { backButtonClass } from "@/components/ui/top-bar";

/**
 * Phase I-4: the frame of every Beryva key page (/wallet/keys/…): setup,
 * unlock, restore, show phrase, change PIN, add passkey.
 *
 * These pages get a stricter CSP and Trusted Types, set per document by
 * middleware.ts. A client-side navigation would keep the previous page's
 * document (and its CSP, and the social app's code), so this guard only
 * renders the page when the document itself was loaded as a key page, and
 * reloads otherwise. Leaving the page stops the key worker, which drops
 * anything it held. There's no app navigation here on purpose; every way
 * out is a full page load.
 */
export function KeyPageFrame({ title, locked = true, children }: { title: string; locked?: boolean; children: ReactNode }) {
  // Phase UI: the sub-page top from the Setup and Unlock designs: a round back button
  // (a plain link: leaving is a full page load), the title, the test-network and lock words.
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    const loadedAs = nav ? new URL(nav.name).pathname : window.location.pathname;
    if (!loadedAs.startsWith("/wallet/keys/")) {
      window.location.reload();
      return;
    }
    setReady(true);
    const stop = () => stopKeyWorker();
    window.addEventListener("pagehide", stop);
    return () => {
      window.removeEventListener("pagehide", stop);
      stopKeyWorker();
    };
  }, []);

  return (
    <div className="min-h-dvh bg-bg">
      <header className="mx-auto flex w-full max-w-xl items-center gap-3 px-5 pt-6">
        <a href="/wallet" aria-label="Back to Wallet" className={backButtonClass}>
          <ChevronLeft className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
        </a>
        <h1 className="min-w-0 flex-1 truncate text-xl font-bold text-text">{title}</h1>
      </header>
      <main className="mx-auto flex w-full max-w-xl flex-col gap-4 px-5 pb-10 pt-4">
        <p className="flex flex-wrap gap-2">
          <TestnetBadge />
          <LockBadge locked={locked} />
        </p>
        {ready ? children : <p className="text-sm text-text-muted">Loading…</p>}
      </main>
    </div>
  );
}
