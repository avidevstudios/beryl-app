import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { hangUpCall } from "@/server/services/group-call.service";
import { callParamsSchema } from "@/validators/call";
import { Errors, jsonOk, callDenied } from "@/server/lib/api-response";

/**
 * Phase 12b — hangs up: cancels a ringing call (caller), declines it
 * (callee), or ends an accepted one; for a group call (Phase 12c) it leaves
 * it. Takes no body, so navigator.sendBeacon can call it when the page
 * unloads.
 */
export async function POST(_req: NextRequest, props: { params: Promise<{ callId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = callParamsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid call id.");
  const result = await hangUpCall(parsed.data.callId, userId);
  if (!result.ok) return callDenied(result);
  return jsonOk({ call: result.call });
}
