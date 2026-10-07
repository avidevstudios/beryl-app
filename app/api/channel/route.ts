import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { updateChannelProfileSchema } from "@/validators/profile";
import { updateChannelProfile, getChannelProfileView } from "@/server/services/profile.service";
import { consumeSettingsRateLimit } from "@/server/services/settings.service";
import { Errors, jsonOk } from "@/server/lib/api-response";

export async function PATCH(req: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const body = await req.json().catch(() => null);
  const parsed = updateChannelProfileSchema.safeParse(body);
  if (!parsed.success) return Errors.badRequest(parsed.error.errors[0]?.message ?? "Invalid channel update.");

  const limit = await consumeSettingsRateLimit(userId);
  if (!limit.ok) return Errors.rateLimited(limit.resetAt);

  const updated = await updateChannelProfile(userId, parsed.data);
  if (!updated) return Errors.notFound("Channel");

  const result = await getChannelProfileView(userId, { userId });
  if (!result.ok) return Errors.internal();

  return jsonOk({ channelProfile: result.profile });
}
