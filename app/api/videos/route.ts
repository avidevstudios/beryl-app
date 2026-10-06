import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { Errors, jsonOk, videoDenied } from "@/server/lib/api-response";
import { postVideo, getVideoFeed } from "@/server/services/channel-video.service";
import { postVideoSchema, videoFeedQuerySchema } from "@/validators/video";

/** Phase 13b — the Channels page: Following or Explore, newest first, cursor-paginated. */
export async function GET(req: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = videoFeedQuerySchema.safeParse({
    tab: req.nextUrl.searchParams.get("tab") ?? undefined,
    cursor: req.nextUrl.searchParams.get("cursor") ?? undefined,
    limit: req.nextUrl.searchParams.get("limit") ?? undefined,
  });
  if (!parsed.success) return Errors.badRequest("Invalid query parameters.");
  return jsonOk(await getVideoFeed(userId, parsed.data.tab, parsed.data));
}

/** Phase 13b — posts a video to your channel (needs a channel; rate-limited; the upload is verified). */
export async function POST(req: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = postVideoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Errors.badRequest(parsed.error.errors[0]?.message ?? "Invalid request.");
  const result = await postVideo(userId, parsed.data);
  if (!result.ok) return videoDenied(result);
  return jsonOk({ video: result.video });
}
