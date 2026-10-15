import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { Errors, jsonOk, videoDenied } from "@/server/lib/api-response";
import { getVideo, updateVideoCaption, deleteVideo } from "@/server/services/channel-video.service";
import { videoParamsSchema, updateVideoSchema } from "@/validators/video";

type Params = { params: Promise<{ videoId: string }> };

/** Phase 13b — one video (the shared link). Not across a block. */
export async function GET(_req: NextRequest, props: Params) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = videoParamsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid video id.");
  const video = await getVideo(parsed.data.videoId, userId);
  if (!video) return videoDenied({ reason: "not_found" });
  return jsonOk({ video });
}

/** Phase 13b — the owner edits the caption. */
export async function PATCH(req: NextRequest, props: Params) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = videoParamsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid video id.");
  const body = updateVideoSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return Errors.badRequest(body.error.errors[0]?.message ?? "Invalid request.");
  const result = await updateVideoCaption(parsed.data.videoId, userId, body.data.caption);
  if (!result.ok) return videoDenied(result);
  return jsonOk({ updated: true });
}

/** Phase 13b — the owner deletes the video (comments, likes, views, notifications and the file go too). */
export async function DELETE(_req: NextRequest, props: Params) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = videoParamsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid video id.");
  const result = await deleteVideo(parsed.data.videoId, userId);
  if (!result.ok) return videoDenied(result);
  return jsonOk({ deleted: true });
}
