import { Errors, jsonError, jsonOk } from "@/server/lib/api-response";
import { getCurrentSession } from "@/server/lib/session";
import { rateLimiter } from "@/server/lib/rate-limit";
import { isBeryvaEnabled } from "@/server/beryva/config";
import { activePauses, moneyControlOf } from "@/server/beryva/controls";

export const dynamic = "force-dynamic";

/**
 * Phase A-1: what's paused in the money area, and whether this person's
 * money is frozen, for the banner on the wallet pages. Answers even while
 * the whole money area is paused (it doesn't go through beryvaRoute).
 */
export async function GET() {
  if (!isBeryvaEnabled()) return jsonError(404, "BitKorra isn't available.", "beryva_disabled");
  const session = await getCurrentSession();
  if (!session) return Errors.unauthorized();
  const rl = await rateLimiter.consume(`beryva-pauses:${session.userId}`, 60, 60);
  if (!rl.allowed) return Errors.rateLimited(rl.resetAt);
  const [pauses, control] = await Promise.all([activePauses(), moneyControlOf(session.userId)]);
  return jsonOk({ pauses: pauses.map((p) => ({ key: p.key, message: p.message })), frozen: Boolean(control?.frozenAt) });
}
