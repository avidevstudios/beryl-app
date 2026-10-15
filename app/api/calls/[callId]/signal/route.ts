import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { relayAnySignal } from "@/server/services/group-call.service";
import { callParamsSchema, callSignalRequestSchema } from "@/validators/call";
import { Errors, jsonOk, callDenied } from "@/server/lib/api-response";

/**
 * Phase 12b — relays an offer / answer / ICE-candidate batch to the other
 * participant (participants of an accepted call only; size- and
 * rate-limited). Group calls (Phase 12c) name the recipient in `to`; both
 * must be in the call right now. The body is never logged.
 */
export async function POST(req: NextRequest, props: { params: Promise<{ callId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = callParamsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid call id.");
  const body = callSignalRequestSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return Errors.badRequest("Invalid or too large signal.");
  const { to, ...signal } = body.data;
  const result = await relayAnySignal(parsed.data.callId, userId, signal, to);
  if (!result.ok) return callDenied(result);
  return jsonOk({ relayed: true });
}
