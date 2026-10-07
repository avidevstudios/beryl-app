import { NextRequest } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { photoUploadSchema } from "@/validators/media";
import { setChannelPhoto, removeChannelPhoto, type PhotoResult } from "@/server/services/profile-photo.service";
import { Errors, jsonError, jsonOk, mediaRejected } from "@/server/lib/api-response";

function respond(result: PhotoResult) {
  if (result.ok) return jsonOk({ avatarUrl: result.url });
  if (result.reason === "rate_limited") return Errors.rateLimited(result.resetAt);
  if (result.reason === "invalid_attachment") return mediaRejected(result.attachmentReason);
  return jsonError(409, "Set up your channel first.", "no_channel");
}

/**
 * Phase 14 — sets your channel's photo from an image the client already uploaded
 * directly to Cloudinary (/api/uploads/sign, purpose "channel_photo"). The
 * asset is verified with Cloudinary before its URL is saved.
 */
export async function PUT(req: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const body = await req.json().catch(() => null);
  const parsed = photoUploadSchema.safeParse(body);
  if (!parsed.success) return Errors.badRequest(parsed.error.errors[0]?.message ?? "Invalid photo.");

  return respond(await setChannelPhoto(userId, parsed.data.asset));
}

/** Phase 14 — removes your channel's photo. */
export async function DELETE() {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  return respond(await removeChannelPhoto(userId));
}
