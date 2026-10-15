import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { acceptCall } from "@/server/services/call.service";
import { callParamsSchema, acceptCallSchema } from "@/validators/call";
import { Errors, jsonOk, callDenied } from "@/server/lib/api-response";

/** Phase 12b — answers a ringing call in this tab (deviceId). Only one tab/request can win. */
export async function POST(req: NextRequest, props: { params: Promise<{ callId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = callParamsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid call id.");
  const body = acceptCallSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return Errors.badRequest("Invalid request.");
  const result = await acceptCall(parsed.data.callId, userId, body.data.deviceId);
  if (!result.ok) return callDenied(result);
  return jsonOk({ call: result.call });
}
