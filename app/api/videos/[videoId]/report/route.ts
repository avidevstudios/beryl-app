import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { Errors, jsonOk, videoDenied } from "@/server/lib/api-response";
import { reportVideo } from "@/server/services/channel-video.service";
import { reportPostSchema, videoParamsSchema } from "@/validators/video";
import type { ReportReason } from "@/lib/channel-config";

/** Phase C-1: reports a post for review (stored as an open Report). Rate-limited. */
export async function POST(req: NextRequest, props: { params: Promise<{ videoId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = videoParamsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid video id.");
  const body = reportPostSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return Errors.badRequest(body.error.errors[0]?.message ?? "Choose a reason.");
  const result = await reportVideo(parsed.data.videoId, userId, { reason: body.data.reason as ReportReason, details: body.data.details });
  if (!result.ok) return videoDenied(result);
  return jsonOk({ reported: true });
}
