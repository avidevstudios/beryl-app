import { connectToDatabase } from "@/lib/mongodb";
import { RateLimit } from "@/models/RateLimit";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: Date;
}

export interface RateLimiter {
  /** Consumes one unit from the window for `key`. */
  consume(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult>;
}

function windowStartFor(windowSeconds: number, now: Date): Date {
  const ms = windowSeconds * 1000;
  return new Date(Math.floor(now.getTime() / ms) * ms);
}

/**
 * MongoDB-backed fixed-window limiter. Zero extra infrastructure cost.
 * Swap this for an Upstash Redis (free tier, HTTP-based — works from
 * Vercel serverless) implementation later by writing a class that
 * implements RateLimiter and changing the export below — nothing else
 * in the codebase references MongoDB directly for rate limiting.
 */
class MongoRateLimiter implements RateLimiter {
  async consume(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> {
    await connectToDatabase();
    const now = new Date();
    const windowStart = windowStartFor(windowSeconds, now);
    const resetAt = new Date(windowStart.getTime() + windowSeconds * 1000);
    const compositeKey = `${key}:${windowSeconds}s`;

    const doc = await RateLimit.findOneAndUpdate(
      { key: compositeKey, windowStart },
      {
        $inc: { count: 1 },
        $setOnInsert: {
          key: compositeKey,
          windowStart,
          // TTL a little past the window so a slow request can't race the reaper.
          expiresAt: new Date(resetAt.getTime() + 60_000),
        },
      },
      { upsert: true, new: true }
    );

    const count = doc?.count ?? 1;
    return {
      allowed: count <= limit,
      remaining: Math.max(0, limit - count),
      resetAt,
    };
  }
}

export const rateLimiter: RateLimiter = new MongoRateLimiter();

/** Convenience wrapper for the two phone-search limits (per-10-min and per-day). */
export async function checkPhoneSearchRateLimit(userId: string): Promise<RateLimitResult> {
  const shortWindow = await rateLimiter.consume(`phone-search:${userId}`, 20, 10 * 60);
  if (!shortWindow.allowed) return shortWindow;
  return rateLimiter.consume(`phone-search:${userId}`, 100, 24 * 60 * 60);
}
