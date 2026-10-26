import { NextRequest } from "next/server";
import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { finishPasskeyEnrol } from "@/server/admin/auth.service";
import { readBody, setAdminCookie } from "@/server/admin/guard";
import { authFailure, doorRoute, str } from "@/server/admin/route";

/** Phase A-1: the new admin passkey. It also counts as the step-up. */
export async function POST(req: NextRequest) {
  const door = await doorRoute(req);
  if (!door.ok) return door.response;
  const body = (await readBody(req)) as { challengeId?: unknown; response?: unknown; label?: unknown } | null;
  if (!body?.response || typeof body.response !== "object") return Errors.badRequest("That passkey answer isn't valid.");
  const result = await finishPasskeyEnrol(door.who, { challengeId: str(body.challengeId), response: body.response as RegistrationResponseJSON, label: str(body.label) || undefined });
  if (!result.ok) return authFailure(result);
  await setAdminCookie(result.token);
  return jsonOk({ steppedUp: true, expiresAt: result.session.expiresAt.toISOString() });
}
