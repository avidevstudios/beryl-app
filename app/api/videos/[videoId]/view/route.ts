import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { Errors, jsonOk, videoDenied } from "@/server/lib/api-response";
import { recordVideoView } from "@/server/services/channel-video.service";
import { videoParamsSchema } from "@/validators/video";

/** Phase 13b — records a view (once per person; not the owner). Rate-limited. */
export async function POST(_req: NextRequest, props: { params: Promise<{ videoId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = videoParamsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid video id.");
  const result = await recordVideoView(parsed.data.videoId, userId);
  if (!result.ok) return videoDenied(result);
  return jsonOk({ viewed: true });
}
