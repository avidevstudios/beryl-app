import { NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentUserId } from "@/server/lib/session";
import { startGroupCall, getActiveGroupCall } from "@/server/services/group-call.service";
import { startGroupCallSchema } from "@/validators/call";
import { Errors, jsonOk, callDenied } from "@/server/lib/api-response";

const paramsSchema = z.object({ groupId: z.string().length(24) });

/** Phase 12c — the group's ongoing call, if any (the "Ongoing call" banner). Members only. */
export async function GET(_req: NextRequest, props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = paramsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid group id.");
  const result = await getActiveGroupCall(parsed.data.groupId, userId);
  if (!result.ok) return Errors.notFound("Group");
  return jsonOk({ call: result.call });
}

/** Phase 12c — starts a group call (members who may send messages). If one is already going: 409 call_in_progress. */
export async function POST(req: NextRequest, props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = paramsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid group id.");
  const body = startGroupCallSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return Errors.badRequest("Invalid request.");

  const result = await startGroupCall(parsed.data.groupId, userId, body.data.type, body.data.deviceId);
  // "call_in_progress": the client reads the call from GET and joins it instead.
  if (!result.ok) return callDenied(result);
  return jsonOk({ call: result.call, viewerId: result.viewerId });
}
