import { NextRequest } from "next/server";
import { DEMO_TEXT } from "@/server/demo/config";
import { demoRefusal } from "@/server/demo/guard";
import { getCurrentUserId } from "@/server/lib/session";
import { rateLimiter } from "@/server/lib/rate-limit";
import { createSignedUpload } from "@/server/services/media.service";
import { signUploadSchema } from "@/validators/media";
import { Errors, jsonOk, mediaRejected } from "@/server/lib/api-response";

/**
 * Phase 7 — issues a signed, single-destination Cloudinary upload for an
 * authorized upload context (see media.service.ts). Returns a signature,
 * never the API secret, and never receives file bytes: the browser uploads
 * straight to Cloudinary with the returned fields. Response shape:
 * types/media.ts's SignedUploadPayload.
 */
export async function POST(req: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  // Phase DEMO: demo accounts are anonymous, so they can't put files on the app's media storage.
  const demo = await demoRefusal(userId, DEMO_TEXT.uploads);
  if (demo) return demo;

  const body = await req.json().catch(() => null);
  const parsed = signUploadSchema.safeParse(body);
  if (!parsed.success) return Errors.badRequest(parsed.error.errors[0]?.message ?? "Invalid upload request.");

  const limit = await rateLimiter.consume(`upload-sign:${userId}`, 60, 10 * 60);
  if (!limit.allowed) return Errors.rateLimited(limit.resetAt);

  const result = await createSignedUpload(userId, parsed.data);
  if (!result.ok) {
    if (result.category === "forbidden") return Errors.forbidden(result.reason);
    return mediaRejected(result.reason);
  }

  return jsonOk(result.payload);
}
