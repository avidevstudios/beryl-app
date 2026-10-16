import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { Errors, jsonError, jsonOk } from "@/server/lib/api-response";
import { getSong } from "@/server/services/song.service";
import { listPostsWithSong } from "@/server/services/channel-video.service";
import { songParamsSchema } from "@/validators/song";
import { pageQuerySchema } from "@/validators/video";

/** Phase C-3: one song and the Channels posts that use it (newest first, nothing across a block). */
export async function GET(req: NextRequest, props: { params: Promise<{ songId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = songParamsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid song id.");
  const query = pageQuerySchema.safeParse({
    cursor: req.nextUrl.searchParams.get("cursor") ?? undefined,
    limit: req.nextUrl.searchParams.get("limit") ?? undefined,
  });
  if (!query.success) return Errors.badRequest("Invalid query parameters.");
  const song = await getSong(parsed.data.songId);
  if (!song) return jsonError(404, "This song isn't available.", "not_found");
  return jsonOk({ song, posts: await listPostsWithSong(parsed.data.songId, userId, query.data) });
}
