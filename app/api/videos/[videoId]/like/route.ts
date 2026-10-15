import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { Errors, jsonOk, videoDenied } from "@/server/lib/api-response";
import { setVideoLike } from "@/server/services/channel-video.service";
import { videoParamsSchema } from "@/validators/video";

type Params = { params: Promise<{ videoId: string }> };

async function handle(params: Awaited<Params["params"]>, like: boolean) {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = videoParamsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid video id.");
  const result = await setVideoLike(parsed.data.videoId, userId, like);
  if (!result.ok) return videoDenied(result);
  return jsonOk({ liked: result.liked, likeCount: result.likeCount });
}

/** Phase 13b — like (once per person; repeating does nothing). Rate-limited. */
export async function POST(_req: NextRequest, props: Params) {
  const params = await props.params;
  return handle(params, true);
}

/** Phase 13b — unlike. */
export async function DELETE(_req: NextRequest, props: Params) {
  const params = await props.params;
  return handle(params, false);
}
