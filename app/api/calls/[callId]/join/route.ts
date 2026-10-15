import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { joinGroupCall } from "@/server/services/group-call.service";
import { callParamsSchema, joinGroupCallSchema } from "@/validators/call";
import { Errors, jsonOk, callDenied } from "@/server/lib/api-response";

/** Phase 12c — joins a group's ongoing call (current members; at most 4 people; not while on another call). */
export async function POST(req: NextRequest, props: { params: Promise<{ callId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = callParamsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid call id.");
  const body = joinGroupCallSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return Errors.badRequest("Invalid request.");
  const result = await joinGroupCall(parsed.data.callId, userId, body.data.deviceId);
  if (!result.ok) return callDenied(result);
  return jsonOk({ call: result.call, viewerId: result.viewerId });
}
