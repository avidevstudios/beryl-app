import { NextRequest } from "next/server";
import { jsonOk, Errors } from "@/server/lib/api-response";
import { rateLimiter } from "@/server/lib/rate-limit";
import { checkAdminSession, doorView } from "@/server/admin/auth.service";
import { adminCookie } from "@/server/admin/guard";
import { doorRoute } from "@/server/admin/route";
import { ADMIN_RATE_LIMITS } from "@/lib/admin/config";

export const dynamic = "force-dynamic";

/** Phase A-1: what the console's door shows: the role, which factors exist, whether a step-up is live. */
export async function GET(req: NextRequest) {
  const door = await doorRoute(req);
  if (!door.ok) return door.response;
  const rl = await rateLimiter.consume(`admin-read:${door.who.userId}`, ADMIN_RATE_LIMITS.read.limit, ADMIN_RATE_LIMITS.read.windowSeconds);
  if (!rl.allowed) return Errors.rateLimited(rl.resetAt);
  const view = await doorView(door.who.userId);
  const live = await checkAdminSession(door.who.userId, door.who.sessionId, await adminCookie(), { touch: false });
  return jsonOk({ door: view, steppedUp: live.ok });
}
