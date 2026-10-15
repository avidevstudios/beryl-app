import { NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentUserId } from "@/server/lib/session";
import { listJoinRequests, cancelJoinRequest } from "@/server/services/group-invite.service";
import { Errors, jsonOk, groupJoinDenied } from "@/server/lib/api-response";

const paramsSchema = z.object({ groupId: z.string().length(24) });

/** Phase 12 — pending join requests (admins only). */
export async function GET(_req: NextRequest, props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = paramsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid group id.");

  const result = await listJoinRequests(parsed.data.groupId, userId);
  if (!result.ok) return groupJoinDenied(result);
  return jsonOk({ requests: result.requests });
}

/** Phase 12 — cancels YOUR pending request to join this group. */
export async function DELETE(_req: NextRequest, props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = paramsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid group id.");

  const result = await cancelJoinRequest(parsed.data.groupId, userId);
  if (!result.ok) return groupJoinDenied(result);
  return jsonOk({ cancelled: true });
}
