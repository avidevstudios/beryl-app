import * as Sentry from "@sentry/nextjs";

/**
 * Phase S-1: server and edge error tracking (Sentry, only when
 * NEXT_PUBLIC_SENTRY_DSN is set). lib/sentry-scrub.ts drops request data,
 * user details and anything from the key pages.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" || process.env.NEXT_RUNTIME === "edge") {
    const { scrubBreadcrumb, scrubEvent, sentryOptions } = await import("@/lib/sentry-scrub");
    Sentry.init({
      ...sentryOptions(),
      beforeSend: (event) => scrubEvent(event),
      beforeBreadcrumb: (crumb) => scrubBreadcrumb(crumb),
    });
  }
}

export const onRequestError = Sentry.captureRequestError;
