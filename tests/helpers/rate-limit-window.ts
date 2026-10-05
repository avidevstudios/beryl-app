import { onTestFinished, vi } from "vitest";

/**
 * The shared rate limiter (server/lib/rate-limit.ts) uses fixed windows
 * aligned to the epoch. A test that makes N calls and expects call N+1 to
 * be refused — or expects a repeat to land inside a cooldown — fails if
 * its calls straddle a window boundary, which happens on a slow run.
 *
 * Call this at the start of such a test (before creating any data): it
 * fakes Date only and moves the clock forward to just after the start of a
 * fresh window. Windows are epoch-aligned, so the start of the largest
 * window the test depends on is also the start of every smaller one.
 * Real timers are restored when the test finishes.
 */
export function startAtFreshRateLimitWindow(windowSeconds: number): void {
  vi.useFakeTimers({ toFake: ["Date"] });
  const windowMs = windowSeconds * 1000;
  vi.setSystemTime(Math.ceil(Date.now() / windowMs) * windowMs + 1);
  onTestFinished(() => {
    vi.useRealTimers();
  });
}
