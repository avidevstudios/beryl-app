// Phase 12 — the "send them back after sign-in" target (e.g. /join/<token>).
// Only same-site paths are accepted, so ?next= can't become an open redirect.

export function safeNextPath(value: string | null | undefined): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return null;
  return value;
}

/** Reads ?next= from the current URL (browser only). */
export function nextPathFromLocation(): string | null {
  if (typeof window === "undefined") return null;
  return safeNextPath(new URLSearchParams(window.location.search).get("next"));
}
