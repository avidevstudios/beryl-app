import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { updatePersonalProfileSchema } from "@/validators/profile";
import { updatePersonalProfile, getPersonalProfileView } from "@/server/services/profile.service";
import { consumeSettingsRateLimit } from "@/server/services/settings.service";
import { Errors, jsonOk } from "@/server/lib/api-response";

export async function PATCH(req: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const body = await req.json().catch(() => null);
  const parsed = updatePersonalProfileSchema.safeParse(body);
  if (!parsed.success) return Errors.badRequest(parsed.error.errors[0]?.message ?? "Invalid profile update.");

  const limit = await consumeSettingsRateLimit(userId);
  if (!limit.ok) return Errors.rateLimited(limit.resetAt);

  await updatePersonalProfile(userId, parsed.data);

  const result = await getPersonalProfileView(userId, userId);
  if (!result.ok) return Errors.internal();

  return jsonOk({ profile: result.profile });
}
