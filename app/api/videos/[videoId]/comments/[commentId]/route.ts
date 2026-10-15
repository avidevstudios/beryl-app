import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { Errors, jsonOk, videoDenied } from "@/server/lib/api-response";
import { deleteVideoComment } from "@/server/services/channel-video.service";
import { videoCommentParamsSchema } from "@/validators/video";

/** Phase 13b — deletes a comment: its author or the video's owner. */
export async function DELETE(_req: NextRequest, props: { params: Promise<{ videoId: string; commentId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = videoCommentParamsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid id.");
  const result = await deleteVideoComment(parsed.data.videoId, parsed.data.commentId, userId);
  if (!result.ok) return videoDenied(result);
  return jsonOk({ deleted: true });
}
