import { z } from "zod";
import { getCurrentUserId } from "@/server/lib/session";
import { blockUser, unblockUser, type BlockResult } from "@/server/services/block.service";
import { Errors, jsonError, jsonOk } from "@/server/lib/api-response";

const paramsSchema = z.object({ targetUserId: z.string().length(24) });

function respond(result: BlockResult) {
  if (result.ok) return jsonOk({ isBlocked: result.blocked });
  if (result.reason === "rate_limited") return Errors.rateLimited(result.resetAt);
  if (result.reason === "self") return jsonError(400, "You can't block yourself.", "self");
  return Errors.notFound("User");
}

/** Phase 14 — block this person. */
export async function POST(_req: Request, props: { params: Promise<{ targetUserId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = paramsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid user id.");
  return respond(await blockUser(userId, parsed.data.targetUserId));
}

/** Phase 14 — unblock them. */
export async function DELETE(_req: Request, props: { params: Promise<{ targetUserId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = paramsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid user id.");
  return respond(await unblockUser(userId, parsed.data.targetUserId));
}
