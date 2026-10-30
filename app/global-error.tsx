"use client";

import { useEffect } from "react";
import * as Sentry from "@sentry/nextjs";
import "./globals.css";
import { BRAND } from "@/lib/brand";

/** Last resort when the root layout itself fails: it replaces the whole document, so it brings its own <html>. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  // Phase S-1: report it (Sentry, scrubbed in lib/sentry-scrub.ts); the page still never shows the error.
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);
  return (
    <html lang="en">
      <head>
        <title>{`Something went wrong | ${BRAND.name}`}</title>
      </head>
      <body className="min-h-screen bg-background font-sans text-text antialiased">
        <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-6">
          <h1 className="mb-2 text-2xl font-semibold text-text">Something went wrong</h1>
          <p className="mb-6 text-text-muted">{BRAND.name} couldn&apos;t load. Try again in a moment.</p>
          <button
            type="button"
            onClick={reset}
            className="inline-flex h-10 items-center justify-center rounded bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
