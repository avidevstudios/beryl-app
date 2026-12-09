"use client";

import { useEffect } from "react";
import Link from "next/link";
import * as Sentry from "@sentry/nextjs";
import { BRAND } from "@/lib/brand";
import { Button, buttonVariants } from "@/components/ui/button";

/** Shown when a page throws while rendering. Retry re-renders it; the error itself is never displayed. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  // Phase S-1: report it (Sentry, scrubbed in lib/sentry-scrub.ts).
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-6">
      <h1 className="mb-2 text-2xl font-extrabold text-text">Something went wrong</h1>
      <p className="mb-6 text-text-muted">This page couldn&apos;t load. Try again, or go back to {BRAND.key === "bitkorra" ? "your wallet" : "your chats"}.</p>
      <div className="flex flex-col gap-3">
        <Button onClick={reset}>Try again</Button>
        <Link href="/" className={buttonVariants({ variant: "secondary" })}>
          Go to {BRAND.name}
        </Link>
      </div>
    </main>
  );
}
