import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { recordStatusView } from "@/server/services/status.service";
import { statusParamsSchema } from "@/validators/status";
import { Errors, jsonOk, statusDenied } from "@/server/lib/api-response";

/** Phase 13a — records that you opened a status (once; your own don't count). Rate-limited. */
export async function POST(_req: NextRequest, props: { params: Promise<{ statusId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = statusParamsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid status id.");
  const result = await recordStatusView(parsed.data.statusId, userId);
  if (!result.ok) return statusDenied(result);
  return jsonOk({ viewed: true });
}
