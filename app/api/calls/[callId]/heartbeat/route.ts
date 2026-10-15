import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { heartbeatAnyCall } from "@/server/services/group-call.service";
import { callParamsSchema, callHeartbeatSchema } from "@/validators/call";
import { Errors, jsonOk, callDenied } from "@/server/lib/api-response";

/**
 * Phase 12b — "still on the call" (every 15 s). A side silent for 45 s ends
 * a 1:1 call / drops you from a group call. Group calls (Phase 12c) also
 * send your mute/camera state.
 */
export async function POST(req: NextRequest, props: { params: Promise<{ callId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = callParamsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid call id.");
  // The body is optional (1:1 calls send none).
  const text = await req.text().catch(() => "");
  let json: unknown;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    return Errors.badRequest("Invalid request.");
  }
  const body = callHeartbeatSchema.safeParse(json);
  if (!body.success) return Errors.badRequest("Invalid request.");
  const result = await heartbeatAnyCall(parsed.data.callId, userId, body.data);
  if (!result.ok) return callDenied({ reason: "not_active" });
  return jsonOk({ ok: true });
}
