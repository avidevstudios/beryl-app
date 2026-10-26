import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { communityDenied, isObjectId, signedIn } from "@/server/lib/community-route";
import { escalateReports } from "@/server/services/community-post.service";
import { rateLimiter } from "@/server/lib/rate-limit";

type Params = { params: Promise<{ communityId: string; postId: string }> };

/** Phase A-1: a moderator sends a report they can't settle to Beryl's moderators. */
export async function POST(_req: NextRequest, props: Params) {
  const userId = await signedIn();
  if (!userId) return Errors.unauthorized();
  const { communityId, postId } = await props.params;
  if (!isObjectId(communityId) || !isObjectId(postId)) return Errors.badRequest("Invalid id.");
  const limit = await rateLimiter.consume(`community-escalate:${userId}`, 30, 60 * 60);
  if (!limit.allowed) return Errors.rateLimited(limit.resetAt);
  const result = await escalateReports(communityId, userId, postId);
  if (!result.ok) return communityDenied(result);
  return jsonOk({ escalated: true });
}
