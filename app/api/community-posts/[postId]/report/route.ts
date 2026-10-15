import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { communityDenied, isObjectId, readJson, signedIn } from "@/server/lib/community-route";
import { reportPost } from "@/server/services/community-post.service";
import { reportPostSchema } from "@/validators/video";
import type { ReportReason } from "@/lib/channel-config";

type Params = { params: Promise<{ postId: string }> };

/** Phase C-2: a member reports a post (reason plus optional text). The moderators are told. Rate-limited. */
export async function POST(req: NextRequest, props: Params) {
  const userId = await signedIn();
  if (!userId) return Errors.unauthorized();
  const { postId } = await props.params;
  if (!isObjectId(postId)) return Errors.badRequest("Invalid post id.");
  const body = await readJson(req, reportPostSchema);
  if (!body.ok) return body.response;
  const result = await reportPost(postId, userId, { reason: body.data.reason as ReportReason, details: body.data.details });
  if (!result.ok) return communityDenied(result);
  return jsonOk({ reported: true });
}
