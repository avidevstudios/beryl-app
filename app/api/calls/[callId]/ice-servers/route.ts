import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { getIceServersForCall } from "@/server/services/group-call.service";
import { callParamsSchema } from "@/validators/call";
import { Errors, jsonOk, callDenied } from "@/server/lib/api-response";

/** Phase 12b — STUN, plus short-lived TURN credentials when configured; only for a participant of an active call. */
export async function GET(_req: NextRequest, props: { params: Promise<{ callId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = callParamsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid call id.");
  const result = await getIceServersForCall(parsed.data.callId, userId);
  if (!result.ok) return callDenied(result);

  const res = jsonOk({ iceServers: result.iceServers, expiresAt: result.expiresAt });
  // TURN credentials must never be cached by a browser or proxy.
  res.headers.set("Cache-Control", "no-store");
  return res;
}
