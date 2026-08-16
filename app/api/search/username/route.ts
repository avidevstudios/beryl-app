import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { getChannelProfileView } from "@/server/services/profile.service";
import { usernameSearchSchema } from "@/validators/search";
import { Errors, jsonOk } from "@/server/lib/api-response";

/**
 * Username search. Resolves to a ChannelProfileSummary ONLY — this
 * endpoint never returns a phone number, never returns chat access, and
 * never returns the underlying User document. Chat only unlocks once
 * Friendship exists (see relationship.service.ts / canMessage), enforced
 * at message-send time, not here.
 *
 * DTO shape comes from profile.service.ts's getChannelProfileView, the
 * same builder used by GET /api/channel/[username] and (later) video
 * author cards — one definition of "what a channel profile looks like",
 * not one per call site.
 */
export async function GET(req: NextRequest) {
  const viewerId = await getCurrentUserId();
  if (!viewerId) return Errors.unauthorized();

  const q = req.nextUrl.searchParams.get("q") ?? "";
  const parsed = usernameSearchSchema.safeParse({ username: q });
  if (!parsed.success) return Errors.badRequest(parsed.error.errors[0]?.message ?? "Invalid username.");

  const result = await getChannelProfileView(viewerId, { username: parsed.data.username });
  if (!result.ok) return jsonOk({ found: false });

  return jsonOk({ found: true, channelProfile: result.profile });
}
