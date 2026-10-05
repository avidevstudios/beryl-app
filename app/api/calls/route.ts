import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { startCall, listCalls } from "@/server/services/call.service";
import { startCallSchema, callHistoryQuerySchema } from "@/validators/call";
import { Errors, jsonOk, callDenied } from "@/server/lib/api-response";

/** Phase 12b — call history (All / Missed / Incoming / Outgoing), newest first. */
export async function GET(req: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = callHistoryQuerySchema.safeParse({
    filter: req.nextUrl.searchParams.get("filter") ?? undefined,
    cursor: req.nextUrl.searchParams.get("cursor") ?? undefined,
    limit: req.nextUrl.searchParams.get("limit") ?? undefined,
  });
  if (!parsed.success) return Errors.badRequest("Invalid query parameters.");
  return jsonOk(await listCalls(userId, parsed.data));
}

/** Phase 12b — starts a 1:1 call (canCall; "busy" if they're on another call). Rate-limited. */
export async function POST(req: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = startCallSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Errors.badRequest("Invalid request.");

  const result = await startCall(userId, parsed.data.calleeId, parsed.data.type, parsed.data.deviceId);
  if (!result.ok) return callDenied(result);
  return jsonOk({ call: result.call });
}
