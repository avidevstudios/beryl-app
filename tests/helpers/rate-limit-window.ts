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

/**
 * Puts the limiter's counter for `key` at `count` in the current window, so
 * a rate-limit test needs only a call or two instead of `limit` real calls
 * (hundreds of writes are slow on WiredTiger). Mirrors MongoRateLimiter's
 * storage in server/lib/rate-limit.ts: one RateLimit row per
 * ("<key>:<windowSeconds>s", epoch-aligned windowStart). Use together with
 * startAtFreshRateLimitWindow so the window can't roll over mid-test.
 */
export async function seedRateLimit(key: string, windowSeconds: number, count: number): Promise<void> {
  const { RateLimit } = await import("@/models/RateLimit");
  const windowMs = windowSeconds * 1000;
  const windowStart = new Date(Math.floor(Date.now() / windowMs) * windowMs);
  await RateLimit.updateOne(
    { key: `${key}:${windowSeconds}s`, windowStart },
    { $set: { count, expiresAt: new Date(windowStart.getTime() + windowMs + 60_000) } },
    { upsert: true }
  );
}
