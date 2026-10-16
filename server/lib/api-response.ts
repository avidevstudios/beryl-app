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

const MESSAGE_ACTION_ERRORS: Record<string, { status: number; message: string }> = {
  not_found: { status: 404, message: "Message not found." },
  not_participant: { status: 403, message: "You're not part of this conversation." },
  not_member: { status: 403, message: "You're not a member of this group." },
  not_owner: { status: 403, message: "You can only do that with your own messages." },
  message_deleted: { status: 409, message: "This message was deleted." },
  edit_window_expired: { status: 403, message: "Messages can only be edited within 15 minutes of sending." },
  delete_window_expired: { status: 403, message: "Messages can only be deleted for everyone within 1 hour of sending." },
  not_editable: { status: 403, message: "This message can't be edited." },
  not_forwardable: { status: 403, message: "This message can't be forwarded." },
  empty_text: { status: 400, message: "Message can't be empty." },
  invalid_reply: { status: 400, message: "The message you're replying to is no longer available." },
  insufficient_role: { status: 403, message: "Only admins can send messages in this group." },
};

/** Phase 10 — a denied message action. The reason goes in `code`; the message is user-presentable. */
export function messageActionDenied(result: { reason: string; resetAt?: Date }) {
  if (result.reason === "rate_limited" && result.resetAt) return Errors.rateLimited(result.resetAt);
  const known = MESSAGE_ACTION_ERRORS[result.reason];
  if (known) return jsonError(known.status, known.message, result.reason);
  return Errors.forbidden(result.reason);
}

const GROUP_JOIN_ERRORS: Record<string, { status: number; message: string }> = {
  invalid_link: { status: 404, message: "This invite link is invalid or has expired." },
  already_member: { status: 409, message: "You're already a member of this group." },
  group_full: { status: 409, message: "This group is full." },
  not_found: { status: 404, message: "Join request not found." },
  blocked: { status: 403, message: "You can't approve this request." },
  insufficient_role: { status: 403, message: "Only admins can do that." },
  not_member: { status: 403, message: "You're not a member of this group." },
};

/** Phase 12 — a refused invite-link or join-request action. The reason goes in `code`; the message is user-presentable. */
export function groupJoinDenied(result: { reason: string; resetAt?: Date }) {
  if (result.reason === "rate_limited" && result.resetAt) return Errors.rateLimited(result.resetAt);
  const known = GROUP_JOIN_ERRORS[result.reason];
  if (known) return jsonError(known.status, known.message, result.reason);
  return Errors.forbidden(result.reason);
}

const CALL_ERRORS: Record<string, { status: number; message: string }> = {
  not_found: { status: 404, message: "Call not found." },
  not_ringing: { status: 409, message: "This call isn't ringing any more." },
  not_active: { status: 409, message: "This call has ended." },
  busy: { status: 409, message: "They're on another call." },
  already_in_call: { status: 409, message: "You're already in a call." },
  self: { status: 400, message: "You can't call yourself." },
  // Phase 12c — group calls.
  call_in_progress: { status: 409, message: "There's already a call in this group. Join it instead." },
  call_full: { status: 409, message: "This call is full." },
  bad_recipient: { status: 400, message: "That person isn't in this call." },
  insufficient_role: { status: 403, message: "Only admins can start calls in this group." },
};

/** Phase 12b — a refused call action. The reason goes in `code`; the message is user-presentable. */
export function callDenied(result: { reason: string; resetAt?: Date }) {
  if (result.reason === "rate_limited" && result.resetAt) return Errors.rateLimited(result.resetAt);
  const known = CALL_ERRORS[result.reason];
  if (known) return jsonError(known.status, known.message, result.reason);
  // canCall's denials (blocked either way, or the callee's privacy setting) — one plain answer.
  return jsonError(403, "You can't call this person.", result.reason);
}

const STATUS_ERRORS: Record<string, { status: number; message: string }> = {
  not_found: { status: 404, message: "This status isn't available." },
  limit_reached: { status: 409, message: "You already have 30 active statuses. Delete one or wait for one to expire." },
  empty_text: { status: 400, message: "Write something first." },
  invalid_background: { status: 400, message: "Choose one of the background colours." },
  missing_media: { status: 400, message: "Upload a photo or video first." },
  empty_audience: { status: 400, message: "Choose at least one friend." },
  self: { status: 400, message: "You can't reply to your own status." },
  song_not_allowed: { status: 400, message: "Songs go on photo and video statuses." },
  song_unavailable: { status: 400, message: "That song isn't available any more. Choose another one." },
  invalid_song_clip: { status: 400, message: "Choose a part of the song between 15 and 60 seconds long." },
};

/** Phase 13a — a refused status action. The reason goes in `code`; the message is user-presentable. */
export function statusDenied(result: { reason: string; resetAt?: Date; attachmentReason?: MediaRejectionReason }) {
  if (result.reason === "rate_limited" && result.resetAt) return Errors.rateLimited(result.resetAt);
  if (result.reason === "invalid_attachment" && result.attachmentReason) return mediaRejected(result.attachmentReason);
  const known = STATUS_ERRORS[result.reason];
  if (known) return jsonError(known.status, known.message, result.reason);
  // canMessage's refusals for a reply (blocked, privacy).
  return jsonError(403, "You can't reply to this person.", result.reason);
}

const VIDEO_ERRORS: Record<string, { status: number; message: string }> = {
  not_found: { status: 404, message: "This post isn't available." },
  no_channel: { status: 403, message: "Create your channel before posting." },
  own_post: { status: 400, message: "That's your own post." },
  song_unavailable: { status: 400, message: "That song isn't available any more. Choose another one." },
  invalid_song_clip: { status: 400, message: "Choose a part of the song between 15 and 60 seconds long." },
  forbidden: { status: 403, message: "You can't do that." },
};

/** Phase 13b — a refused channel-video action. The reason goes in `code`; the message is user-presentable. */
export function videoDenied(result: { reason: string; resetAt?: Date; attachmentReason?: MediaRejectionReason }) {
  if (result.reason === "rate_limited" && result.resetAt) return Errors.rateLimited(result.resetAt);
  if (result.reason === "invalid_attachment" && result.attachmentReason) return mediaRejected(result.attachmentReason);
  const known = VIDEO_ERRORS[result.reason];
  if (known) return jsonError(known.status, known.message, result.reason);
  return Errors.forbidden(result.reason);
}
