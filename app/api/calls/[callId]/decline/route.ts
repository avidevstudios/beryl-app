import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { declineCall } from "@/server/services/call.service";
import { callParamsSchema } from "@/validators/call";
import { Errors, jsonOk, callDenied } from "@/server/lib/api-response";

/** Phase 12b — declines a ringing call (callee only). */
export async function POST(_req: NextRequest, { params }: { params: { callId: string } }) {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = callParamsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid call id.");
  const result = await declineCall(parsed.data.callId, userId);
  if (!result.ok) return callDenied(result);
  return jsonOk({ call: result.call });
}
