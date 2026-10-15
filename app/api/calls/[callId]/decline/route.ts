import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { declineAnyCall } from "@/server/services/group-call.service";
import { callParamsSchema } from "@/validators/call";
import { Errors, jsonOk, callDenied } from "@/server/lib/api-response";

/** Phase 12b — declines a ringing call (callee only). A rung group member (Phase 12c) declining isn't a missed call. */
export async function POST(_req: NextRequest, props: { params: Promise<{ callId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = callParamsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid call id.");
  const result = await declineAnyCall(parsed.data.callId, userId);
  if (!result.ok) return callDenied(result);
  return jsonOk({ call: result.call });
}
