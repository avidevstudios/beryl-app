import { getCurrentUserId } from "@/server/lib/session";
import { rateLimiter } from "@/server/lib/rate-limit";
import { recordHeartbeat } from "@/server/services/presence.service";
import { Errors, jsonOk } from "@/server/lib/api-response";

/** Phase 9 — the open, visible app pings this every ~45s (hooks/use-presence-heartbeat.ts). */
export async function POST() {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  // Generous: the client sends ~1-2/min; this only stops runaway loops.
  const limit = await rateLimiter.consume(`presence-heartbeat:${userId}`, 10, 60);
  if (!limit.allowed) return Errors.rateLimited(limit.resetAt);

  await recordHeartbeat(userId);
  return jsonOk({ ok: true });
}
