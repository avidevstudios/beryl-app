import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { deleteStatus } from "@/server/services/status.service";
import { statusParamsSchema } from "@/validators/status";
import { Errors, jsonOk, statusDenied } from "@/server/lib/api-response";

/** Phase 13a — deletes your own status. */
export async function DELETE(_req: NextRequest, props: { params: Promise<{ statusId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = statusParamsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid status id.");
  const result = await deleteStatus(parsed.data.statusId, userId);
  if (!result.ok) return statusDenied(result);
  return jsonOk({ deleted: true });
}
