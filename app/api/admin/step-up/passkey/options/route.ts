import { NextRequest } from "next/server";
import { jsonOk } from "@/server/lib/api-response";
import { startPasskeyStepUp } from "@/server/admin/auth.service";
import { authFailure, doorRoute } from "@/server/admin/route";

/** Phase A-1: a passkey challenge for the step-up. */
export async function POST(req: NextRequest) {
  const door = await doorRoute(req);
  if (!door.ok) return door.response;
  const result = await startPasskeyStepUp(door.who);
  if (!result.ok) return authFailure(result);
  return jsonOk({ challengeId: result.challengeId, options: result.options });
}
