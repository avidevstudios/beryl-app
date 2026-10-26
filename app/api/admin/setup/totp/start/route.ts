import { NextRequest } from "next/server";
import { jsonOk } from "@/server/lib/api-response";
import { startTotpEnrol } from "@/server/admin/auth.service";
import { readBody } from "@/server/admin/guard";
import { authFailure, doorRoute, str } from "@/server/admin/route";

/** Phase A-1: setting up an authenticator app (the one-time setup code for a first factor). The secret is shown once, here. */
export async function POST(req: NextRequest) {
  const door = await doorRoute(req);
  if (!door.ok) return door.response;
  const body = (await readBody(req)) as { setupCode?: unknown } | null;
  const result = await startTotpEnrol(door.who, { setupCode: str(body?.setupCode) || undefined });
  if (!result.ok) return authFailure(result);
  return jsonOk({ challengeId: result.challengeId, secret: result.secret, uri: result.uri });
}
