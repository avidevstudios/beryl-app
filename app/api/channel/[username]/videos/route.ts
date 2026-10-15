import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { Errors, jsonOk, videoDenied } from "@/server/lib/api-response";
import { listChannelVideos } from "@/server/services/channel-video.service";
import { usernameSchema } from "@/validators/auth";
import { pageQuerySchema } from "@/validators/video";

/** Phase 13b — a channel's videos, newest first, cursor-paginated. Not across a block. */
export async function GET(req: NextRequest, props: { params: Promise<{ username: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const username = usernameSchema.safeParse(params.username);
  if (!username.success) return Errors.badRequest("Invalid username.");
  const query = pageQuerySchema.safeParse({
    cursor: req.nextUrl.searchParams.get("cursor") ?? undefined,
    limit: req.nextUrl.searchParams.get("limit") ?? undefined,
  });
  if (!query.success) return Errors.badRequest("Invalid query parameters.");
  const result = await listChannelVideos(username.data, userId, query.data);
  if (!result.ok) return videoDenied(result);
  return jsonOk(result.page);
}
