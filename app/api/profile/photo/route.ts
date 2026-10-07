import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { photoUploadSchema } from "@/validators/media";
import { setProfilePhoto, removeProfilePhoto, type PhotoResult } from "@/server/services/profile-photo.service";
import { Errors, jsonError, jsonOk, mediaRejected } from "@/server/lib/api-response";

function respond(result: PhotoResult) {
  if (result.ok) return jsonOk({ avatarUrl: result.url });
  if (result.reason === "rate_limited") return Errors.rateLimited(result.resetAt);
  if (result.reason === "invalid_attachment") return mediaRejected(result.attachmentReason);
  return jsonError(409, "Set up your channel first.", "no_channel");
}

/**
 * Phase 14 — sets your profile photo from an image the client already uploaded
 * directly to Cloudinary (/api/uploads/sign, purpose "profile_photo"). The
 * asset is verified with Cloudinary before its URL is saved.
 */
export async function PUT(req: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const body = await req.json().catch(() => null);
  const parsed = photoUploadSchema.safeParse(body);
  if (!parsed.success) return Errors.badRequest(parsed.error.errors[0]?.message ?? "Invalid photo.");

  return respond(await setProfilePhoto(userId, parsed.data.asset));
}

/** Phase 14 — removes your profile photo. */
export async function DELETE() {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  return respond(await removeProfilePhoto(userId));
}
