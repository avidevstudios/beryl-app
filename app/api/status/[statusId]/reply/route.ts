import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { replyToStatus } from "@/server/services/status.service";
import { statusParamsSchema, statusReplySchema } from "@/validators/status";
import { Errors, jsonOk, statusDenied } from "@/server/lib/api-response";

/** Phase 13a — replies privately to the author, quoting the status (canMessage applies). Rate-limited. */
export async function POST(req: NextRequest, props: { params: Promise<{ statusId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = statusParamsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid status id.");
  const body = statusReplySchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return Errors.badRequest(body.error.errors[0]?.message ?? "Invalid request.");
  const result = await replyToStatus(parsed.data.statusId, userId, body.data.text);
  if (!result.ok) return statusDenied(result);
  return jsonOk({ chatId: result.chatId, message: result.message });
}
