import { NextRequest } from "next/server";
import { jsonOk } from "@/server/lib/api-response";
import { finishTotpEnrol } from "@/server/admin/auth.service";
import { readBody, setAdminCookie } from "@/server/admin/guard";
import { authFailure, doorRoute, str } from "@/server/admin/route";

/** Phase A-1: the first code from the new authenticator app. It also counts as the step-up. */
export async function POST(req: NextRequest) {
  const door = await doorRoute(req);
  if (!door.ok) return door.response;
  const body = (await readBody(req)) as { challengeId?: unknown; code?: unknown } | null;
  const result = await finishTotpEnrol(door.who, { challengeId: str(body?.challengeId), code: str(body?.code).replace(/\s/g, "") });
  if (!result.ok) return authFailure(result);
  await setAdminCookie(result.token);
  return jsonOk({ steppedUp: true, expiresAt: result.session.expiresAt.toISOString() });
}
