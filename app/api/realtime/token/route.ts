import { NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentUserId } from "@/server/lib/session";
import { issueRealtimeToken, MAX_TOPICS_PER_TOKEN, REALTIME_TOPIC_REGEX } from "@/server/services/realtime/realtime-token.service";
import { Errors, jsonError, jsonOk } from "@/server/lib/api-response";

const bodySchema = z.object({
  topics: z.array(z.string().regex(REALTIME_TOPIC_REGEX)).min(1).max(MAX_TOPICS_PER_TOKEN),
});

/**
 * Phase 9 — returns a short-lived Supabase Realtime JWT for the requested
 * private topics (chat:{id} / group:{id}), granting only the ones the
 * signed-in user may join right now. Topics the user isn't allowed on are
 * reported in `denied`; if none are allowed the request is a 403.
 * Rate-limited per user in realtime-token.service.ts.
 */
export async function POST(req: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const body = await req.json().catch(() => null);
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return Errors.badRequest("Invalid realtime topics.");

  const result = await issueRealtimeToken(userId, parsed.data.topics);
  if (!result.ok) {
    if (result.reason === "rate_limited") return Errors.rateLimited(result.resetAt);
    if (result.reason === "not_configured") {
      return jsonError(503, "Live updates aren't configured on this server.", "realtime_not_configured");
    }
    if (result.reason === "forbidden") return Errors.forbidden("realtime_forbidden");
    return Errors.badRequest("Invalid realtime topics.");
  }

  return jsonOk({ token: result.token, expiresAt: result.expiresAt, topics: result.topics, denied: result.denied });
}
