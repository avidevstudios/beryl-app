import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { relaySignal } from "@/server/services/call.service";
import { callParamsSchema, callSignalSchema } from "@/validators/call";
import { Errors, jsonOk, callDenied } from "@/server/lib/api-response";

/**
 * Phase 12b — relays an offer / answer / ICE-candidate batch to the other
 * participant (participants of an accepted call only; size- and
 * rate-limited). The body is never logged.
 */
export async function POST(req: NextRequest, { params }: { params: { callId: string } }) {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = callParamsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid call id.");
  const body = callSignalSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return Errors.badRequest("Invalid or too large signal.");
  const result = await relaySignal(parsed.data.callId, userId, body.data);
  if (!result.ok) return callDenied(result);
  return jsonOk({ relayed: true });
}
