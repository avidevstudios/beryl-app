import { rateLimiter } from "@/server/lib/rate-limit";
import { fail, type LockFailure } from "@/server/beryva/lock/lock.service";
import { SEND_RATE_LIMITS } from "@/lib/beryva/send-config";

/** Phase I-5: per-user rate limits of the send, history and receipt routes (lib/beryva/send-config.ts). */
export async function sendLimited(key: keyof typeof SEND_RATE_LIMITS, userId: string): Promise<LockFailure | null> {
  const { limit, windowSeconds } = SEND_RATE_LIMITS[key];
  const result = await rateLimiter.consume(`beryva-send-${key}:${userId}`, limit, windowSeconds);
  return result.allowed ? null : fail("rate_limited", { resetAt: result.resetAt });
}
