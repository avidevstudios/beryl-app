import { NextRequest } from "next/server";
import { jsonOk } from "@/server/lib/api-response";
import { totpStepUp } from "@/server/admin/auth.service";
import { readBody, setAdminCookie } from "@/server/admin/guard";
import { authFailure, doorRoute, str } from "@/server/admin/route";

/** Phase A-1: the step-up with a 6-digit authenticator code. */
export async function POST(req: NextRequest) {
  const door = await doorRoute(req);
  if (!door.ok) return door.response;
  const body = (await readBody(req)) as { code?: unknown } | null;
  const result = await totpStepUp(door.who, { code: str(body?.code).replace(/\s/g, "") });
  if (!result.ok) return authFailure(result);
  await setAdminCookie(result.token);
  return jsonOk({ steppedUp: true, expiresAt: result.session.expiresAt.toISOString() });
}
