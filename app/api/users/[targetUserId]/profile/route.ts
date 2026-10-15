import { z } from "zod";
import { getCurrentUserId } from "@/server/lib/session";
import { getPersonalProfileView } from "@/server/services/profile.service";
import { Errors, jsonOk } from "@/server/lib/api-response";

const paramsSchema = z.object({ targetUserId: z.string().length(24) });

export async function GET(_req: Request, props: { params: Promise<{ targetUserId: string }> }) {
  const params = await props.params;
  const viewerId = await getCurrentUserId();
  if (!viewerId) return Errors.unauthorized();

  const parsed = paramsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid user id.");

  const result = await getPersonalProfileView(viewerId, parsed.data.targetUserId);
  if (!result.ok) {
    // Deliberately the same generic 404 for "blocked" and "not_found" —
    // never confirm block state to the blocked party.
    return Errors.notFound("Profile");
  }

  return jsonOk({ profile: result.profile });
}
