import * as Sentry from "@sentry/nextjs";
import { isKeyPageUrl, scrubBreadcrumb, scrubEvent, sentryOptions } from "@/lib/sentry-scrub";

// Phase S-1: browser error tracking (lib/sentry-scrub.ts says what is kept out).
// Events go through this app's own /monitoring route, so the CSP needs no outside origin.
// Never started on a key page; and if one is reached later, nothing is sent from it.
if (typeof window !== "undefined" && !isKeyPageUrl(window.location.href)) {
  Sentry.init({
    ...sentryOptions(),
    beforeSend: (event) => scrubEvent(event, window.location.href),
    beforeBreadcrumb: (crumb) => scrubBreadcrumb(crumb),
  });
}

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
