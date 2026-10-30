import type { Breadcrumb, ErrorEvent } from "@sentry/nextjs";
import { APP_BRAND } from "@/lib/brand";

/**
 * Phase S-1: error tracking (Sentry, owner decision 2026-10-30) without
 * personal or money data. Shared by the browser, server and edge setups.
 *
 * - Nothing at all from the key pages (/wallet/keys/…): they handle the
 *   recovery phrase and the lock, so no event or breadcrumb leaves them.
 * - No cookies, headers, request bodies, query strings or user details.
 * - No console breadcrumbs (a log line could hold anything); fetch and
 *   navigation breadcrumbs keep the path only.
 * - Only on when NEXT_PUBLIC_SENTRY_DSN is set; tracing and replays are off.
 */

const KEY_PAGE = /(^|\/\/[^/]+)\/wallet\/keys(\/|$|\?)/;

export function isKeyPageUrl(url: string | undefined | null): boolean {
  if (!url) return false;
  return KEY_PAGE.test(url);
}

/** A URL with its query string and fragment cut off (they can carry ids, codes or amounts). */
export function stripQuery(url: string): string {
  const cut = url.search(/[?#]/);
  return cut === -1 ? url : url.slice(0, cut);
}

export function scrubEvent(event: ErrorEvent, currentUrl?: string | null): ErrorEvent | null {
  if (isKeyPageUrl(currentUrl) || isKeyPageUrl(event.request?.url)) return null;
  if (event.request) {
    event.request = { url: event.request.url ? stripQuery(event.request.url) : undefined, method: event.request.method };
  }
  delete event.user;
  if (event.breadcrumbs) event.breadcrumbs = event.breadcrumbs.map(scrubBreadcrumb).filter((b): b is Breadcrumb => b !== null);
  event.tags = { ...event.tags, brand: APP_BRAND };
  return event;
}

export function scrubBreadcrumb(crumb: Breadcrumb): Breadcrumb | null {
  if (crumb.category === "console") return null;
  const data = crumb.data ? { ...crumb.data } : undefined;
  for (const key of ["url", "from", "to"]) {
    const v = data?.[key];
    if (typeof v === "string") {
      if (isKeyPageUrl(v)) return null;
      data![key] = stripQuery(v);
    }
  }
  return { ...crumb, ...(data ? { data } : {}), message: crumb.category === "ui.input" ? undefined : crumb.message };
}

/** The options every runtime shares. */
export function sentryOptions() {
  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN?.trim();
  return {
    dsn: dsn || undefined,
    enabled: Boolean(dsn),
    environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT?.trim() || (process.env.NODE_ENV === "production" ? "production" : "development"),
    sendDefaultPii: false,
    tracesSampleRate: 0,
    initialScope: { tags: { brand: APP_BRAND } },
  };
}
