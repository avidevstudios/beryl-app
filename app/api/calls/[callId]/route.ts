import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { getAnyCall } from "@/server/services/group-call.service";
import { callParamsSchema } from "@/validators/call";
import { Errors, jsonOk, callDenied } from "@/server/lib/api-response";

/** Phase 12b — one of your calls. Reading it also settles a ring timeout (ringing → missed). */
export async function GET(_req: NextRequest, props: { params: Promise<{ callId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = callParamsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid call id.");
  const call = await getAnyCall(parsed.data.callId, userId);
  if (!call) return callDenied({ reason: "not_found" });
  return jsonOk({ call });
}
