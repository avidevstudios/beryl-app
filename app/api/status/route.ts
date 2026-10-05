import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { createStatus, getStatusFeed } from "@/server/services/status.service";
import { createStatusSchema } from "@/validators/status";
import { Errors, jsonOk, statusDenied } from "@/server/lib/api-response";

/** Phase 13a — the Status page: your statuses, then people with unseen and seen updates. */
export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  return jsonOk(await getStatusFeed(userId));
}

/** Phase 13a — posts a text / photo / video status (rate-limited; at most 30 live). */
export async function POST(req: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = createStatusSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Errors.badRequest(parsed.error.errors[0]?.message ?? "Invalid request.");
  const result = await createStatus(userId, parsed.data);
  if (!result.ok) return statusDenied(result);
  return jsonOk({ status: result.status });
}
