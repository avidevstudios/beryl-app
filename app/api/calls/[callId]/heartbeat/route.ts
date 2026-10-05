import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { heartbeatCall } from "@/server/services/call.service";
import { callParamsSchema } from "@/validators/call";
import { Errors, jsonOk, callDenied } from "@/server/lib/api-response";

/** Phase 12b — "still on the call" (every 15 s). A side silent for 45 s ends the call. */
export async function POST(_req: NextRequest, { params }: { params: { callId: string } }) {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = callParamsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid call id.");
  const result = await heartbeatCall(parsed.data.callId, userId);
  if (!result.ok) return callDenied({ reason: "not_active" });
  return jsonOk({ ok: true });
}
