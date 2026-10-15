import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { Errors, jsonOk, videoDenied } from "@/server/lib/api-response";
import { recordVideoShare } from "@/server/services/channel-video.service";
import { videoParamsSchema } from "@/validators/video";

/** Phase C-1: counts a share (once per person per post). Rate-limited. */
export async function POST(_req: NextRequest, props: { params: Promise<{ videoId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = videoParamsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid video id.");
  const result = await recordVideoShare(parsed.data.videoId, userId);
  if (!result.ok) return videoDenied(result);
  return jsonOk({ shareCount: result.shareCount });
}
