import { getCurrentUserId } from "@/server/lib/session";
import { getChannelProfileView } from "@/server/services/profile.service";
import { usernameSchema } from "@/validators/auth";
import { Errors, jsonOk } from "@/server/lib/api-response";

export async function GET(_req: Request, { params }: { params: { username: string } }) {
  const viewerId = await getCurrentUserId();
  if (!viewerId) return Errors.unauthorized();

  const parsed = usernameSchema.safeParse(params.username);
  if (!parsed.success) return Errors.badRequest("Invalid username.");

  const result = await getChannelProfileView(viewerId, { username: parsed.data });
  if (!result.ok) return Errors.notFound("Channel");

  return jsonOk({ channelProfile: result.profile });
}
