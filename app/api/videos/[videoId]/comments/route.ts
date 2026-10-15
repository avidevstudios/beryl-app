import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { Errors, jsonOk, videoDenied } from "@/server/lib/api-response";
import { addVideoComment, listVideoComments } from "@/server/services/channel-video.service";
import { videoParamsSchema, videoCommentSchema, pageQuerySchema } from "@/validators/video";

type Params = { params: Promise<{ videoId: string }> };

/** Phase 13b — comments, newest first, cursor-paginated (none from people with a block against you). */
export async function GET(req: NextRequest, props: Params) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = videoParamsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid video id.");
  const query = pageQuerySchema.safeParse({
    cursor: req.nextUrl.searchParams.get("cursor") ?? undefined,
    limit: req.nextUrl.searchParams.get("limit") ?? undefined,
  });
  if (!query.success) return Errors.badRequest("Invalid query parameters.");
  const result = await listVideoComments(parsed.data.videoId, userId, query.data);
  if (!result.ok) return videoDenied(result);
  return jsonOk({ items: result.items, nextCursor: result.nextCursor });
}

/** Phase 13b — adds a comment (≤ 500 characters). Rate-limited. */
export async function POST(req: NextRequest, props: Params) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = videoParamsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid video id.");
  const body = videoCommentSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return Errors.badRequest(body.error.errors[0]?.message ?? "Invalid request.");
  const result = await addVideoComment(parsed.data.videoId, userId, body.data.text);
  if (!result.ok) return videoDenied(result);
  return jsonOk({ comment: result.comment });
}
