import { NextResponse } from "next/server";
import type { MediaRejectionReason } from "@/types/media";

export function jsonError(status: number, message: string, code?: string) {
  return NextResponse.json({ error: { message, code } }, { status });
}

export function jsonOk<T>(data: T, status = 200) {
  return NextResponse.json(data, { status });
}

export const Errors = {
  unauthorized: () => jsonError(401, "You must be signed in.", "unauthorized"),
  forbidden: (reason?: string) => jsonError(403, "You don't have permission to do that.", reason ?? "forbidden"),
  notFound: (what = "Resource") => jsonError(404, `${what} not found.`, "not_found"),
  badRequest: (message: string) => jsonError(400, message, "bad_request"),
  rateLimited: (resetAt: Date) =>
    jsonError(429, `Too many requests. Try again after ${resetAt.toISOString()}.`, "rate_limited"),
  internal: () => jsonError(500, "Something went wrong on our end.", "internal_error"),
};

const MEDIA_REJECTION_MESSAGES: Record<MediaRejectionReason, string> = {
  not_configured: "Media uploads aren't available right now.",
  invalid_context: "That upload doesn't belong to this conversation.",
  kind_not_allowed: "That type of file isn't allowed here.",
  unsupported_type: "That file type isn't supported.",
  too_large: "That file is too large.",
  not_found: "The uploaded file couldn't be found. Try uploading it again.",
  type_mismatch: "The uploaded file doesn't match what was expected.",
  unsupported_format: "That file format isn't supported.",
  invalid_dimensions: "That image's dimensions aren't supported.",
  too_long: "That recording is too long.",
  mixed_kinds: "All attachments on one message must be the same type.",
  too_many_attachments: "Too many attachments on one message.",
  verification_failed: "We couldn't verify the uploaded file. Try again.",
};

/** Phase 7 — a rejected upload/attachment. The specific reason goes in `code`; the message is user-presentable. */
export function mediaRejected(reason: MediaRejectionReason) {
  if (reason === "not_configured") return jsonError(503, MEDIA_REJECTION_MESSAGES[reason], reason);
  if (reason === "verification_failed") return jsonError(502, MEDIA_REJECTION_MESSAGES[reason], reason);
  return jsonError(400, MEDIA_REJECTION_MESSAGES[reason], reason);
}
