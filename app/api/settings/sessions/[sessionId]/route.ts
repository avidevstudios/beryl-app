import { z } from "zod";
import { getCurrentSession } from "@/server/lib/session";
import { revokeSession } from "@/server/services/session.service";
import { Errors, jsonError, jsonOk } from "@/server/lib/api-response";

const paramsSchema = z.object({ sessionId: z.string().length(24) });

/** Phase 14 — signs one of your other devices out (your own sessions only; anything else is a 404). */
export async function DELETE(_req: Request, props: { params: Promise<{ sessionId: string }> }) {
  const params = await props.params;
  const session = await getCurrentSession();
  if (!session) return Errors.unauthorized();

  const parsed = paramsSchema.safeParse(params);
  if (!parsed.success) return Errors.notFound("Session");

  const result = await revokeSession(session.userId, session.sessionId, parsed.data.sessionId);
  if (!result.ok) {
    if (result.reason === "rate_limited") return Errors.rateLimited(result.resetAt);
    if (result.reason === "current_session") return jsonError(400, "Use Log out to sign out of this device.", "current_session");
    return Errors.notFound("Session");
  }
  return jsonOk({ revoked: result.revoked });
}
