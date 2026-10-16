import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { searchSongs } from "@/server/services/song.service";
import { songSearchQuerySchema } from "@/validators/song";

/** Phase C-3: search the song library by title or artist (active songs only). Rate-limited. */
export async function GET(req: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = songSearchQuerySchema.safeParse({
    q: req.nextUrl.searchParams.get("q") ?? undefined,
    cursor: req.nextUrl.searchParams.get("cursor") ?? undefined,
    limit: req.nextUrl.searchParams.get("limit") ?? undefined,
  });
  if (!parsed.success) return Errors.badRequest("Invalid query parameters.");
  const result = await searchSongs(userId, parsed.data.q ?? "", parsed.data);
  if (!result.ok) return Errors.rateLimited(result.resetAt);
  return jsonOk({ items: result.items, nextCursor: result.nextCursor });
}
