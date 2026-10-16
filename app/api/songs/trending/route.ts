import { getCurrentUserId } from "@/server/lib/session";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { trendingSongs } from "@/server/services/song.service";

/** Phase C-3: the most used songs. */
export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  return jsonOk({ items: await trendingSongs() });
}
