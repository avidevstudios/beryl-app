import { randomUUID } from "crypto";
import { Types } from "mongoose";
import type { IAttachment } from "@/models/Message";
import {
  ALLOWED_FORMATS_FOR_KIND,
  ALLOWED_KINDS_FOR_PURPOSE,
  ALLOWED_MIME_TYPES,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_ATTACHMENT_FILE_NAME_LENGTH,
  maxDurationFor,
  MAX_IMAGE_DIMENSION,
  RESOURCE_TYPE_FOR_KIND,
  maxBytesFor,
  type MediaKind,
  type UploadPurpose,
  VOICE_NOTE_MAX_SECONDS,
  VOICE_NOTE_WAVEFORM_POINTS,
} from "@/lib/media-config";
import {
  getCloudinaryCredentials,
  signUploadParams,
  uploadUrlFor,
  fetchResource,
  destroyResource,
  CloudinaryNotFoundError,
  type CloudinaryResource,
} from "@/server/services/media/cloudinary";
import { getChatIfParticipant } from "@/server/services/chat.service";
import { canMessage } from "@/server/services/relationship.service";
import { canSendGroupMessage, canChangeGroupInfo } from "@/server/services/group-permission.service";
import type { MediaRejectionReason, SignedUploadPayload, SignUploadRequest, UploadedAssetRef } from "@/types/media";
import { ChannelProfile } from "@/models/ChannelProfile";
import { canEditCommunity, canPostInCommunity } from "@/server/services/community-permission.service";

/**
 * Phase 7 media pipeline — reusable across upload purposes (chat/group
 * message attachments and group avatars today; profile avatars, status and
 * channel media can be added later as new UploadPurpose values).
 *
 *   1. createSignedUpload: authorize the upload CONTEXT with the existing
 *      permission functions, then sign a Cloudinary upload whose public_id
 *      is pinned to a folder derived from (purpose, targetId, uploaderId).
 *   2. The browser uploads the bytes directly to Cloudinary — they never
 *      pass through our API.
 *   3. verifyUploadedAsset: when the client later references the asset,
 *      re-derive the expected folder, look the asset up via Cloudinary's
 *      Admin API, and check it against the kind/size/format/dimension/
 *      duration policy in lib/media-config.ts. Only the server-derived
 *      fields are returned for persistence.
 *
 * Because the signature covers public_id, a client can't reuse a signature
 * to write elsewhere; because verification re-derives the folder from the
 * CURRENT request's context and user, a client can't attach an asset that
 * was uploaded for a different chat/group/purpose or by a different user.
 */

export interface UploadContext {
  purpose: UploadPurpose;
  targetId: string | Types.ObjectId;
  uploaderId: string | Types.ObjectId;
}

export function uploadFolderFor(ctx: UploadContext): string {
  const target = ctx.targetId.toString();
  const uploader = ctx.uploaderId.toString();
  switch (ctx.purpose) {
    case "chat_message":
      return `beryl/chats/${target}/${uploader}`;
    case "group_message":
      return `beryl/groups/${target}/messages/${uploader}`;
    case "group_avatar":
      return `beryl/groups/${target}/avatar/${uploader}`;
    case "status":
      // Phase 13a — a status belongs to its author: one pinned folder per user.
      return `beryl/status/${uploader}`;
    case "channel_video":
      // Phase 13b — your own channel's videos.
      return `beryl/channels/${uploader}/videos`;
    case "channel_post_photo":
      // Phase C-1: the photos of your own channel's photo posts.
      return `beryl/channels/${uploader}/photos`;
    case "community_image":
      // Phase C-2: a community's banner and avatar.
      return `beryl/communities/${target}/images/${uploader}`;
    case "community_post_media":
      // Phase C-2: photos and videos in posts, per community and uploader.
      return `beryl/communities/${target}/posts/${uploader}`;
    case "profile_photo":
      // Phase 14 — your own profile photo.
      return `beryl/users/${uploader}/photo`;
    case "channel_photo":
      // Phase 14 — your own channel's photo.
      return `beryl/channels/${uploader}/photo`;
  }
}

export type UploadAuthorization = { allowed: true } | { allowed: false; reason: string };

/**
 * Reuses the permission functions that already guard the action the upload
 * is FOR — uploading into a chat requires the same bar as messaging it, a
 * group avatar the same bar as changing group info. No separate media
 * permission system.
 */
export async function authorizeUploadContext(
  purpose: UploadPurpose,
  targetId: string,
  userId: string | Types.ObjectId
): Promise<UploadAuthorization> {
  if (!Types.ObjectId.isValid(targetId)) return { allowed: false, reason: "not_found" };

  switch (purpose) {
    case "chat_message": {
      const chat = await getChatIfParticipant(targetId, userId);
      if (!chat) return { allowed: false, reason: "not_participant" };
      const uid = typeof userId === "string" ? new Types.ObjectId(userId) : userId;
      const otherId = chat.participantIds.find((p) => !p.equals(uid));
      if (!otherId) return { allowed: false, reason: "not_participant" };
      const permission = await canMessage(uid, otherId);
      return permission.allowed ? { allowed: true } : { allowed: false, reason: permission.reason ?? "blocked" };
    }
    case "group_message": {
      const permission = await canSendGroupMessage(targetId, userId);
      return permission.allowed ? { allowed: true } : { allowed: false, reason: permission.reason ?? "not_member" };
    }
    case "group_avatar": {
      const permission = await canChangeGroupInfo(targetId, userId);
      return permission.allowed ? { allowed: true } : { allowed: false, reason: permission.reason ?? "not_member" };
    }
    case "status":
      // Your own status only: the target is you.
      return targetId === userId.toString() ? { allowed: true } : { allowed: false, reason: "invalid_context" };
    case "profile_photo":
      // Your own profile only: the target is you.
      return targetId === userId.toString() ? { allowed: true } : { allowed: false, reason: "invalid_context" };
    case "community_image": {
      // Only the community's owner edits its look.
      const permission = await canEditCommunity(targetId, userId);
      return permission ? { allowed: true } : { allowed: false, reason: "not_owner" };
    }
    case "community_post_media": {
      // Only active members post.
      const permission = await canPostInCommunity(targetId, userId);
      return permission ? { allowed: true } : { allowed: false, reason: "not_member" };
    }
    case "channel_video":
    case "channel_post_photo":
    case "channel_photo":
      // Your own channel only — and you need one.
      if (targetId !== userId.toString()) return { allowed: false, reason: "invalid_context" };
      return (await ChannelProfile.exists({ userId: new Types.ObjectId(targetId) }))
        ? { allowed: true }
        : { allowed: false, reason: "no_channel" };
  }
}

export type CreateSignedUploadResult =
  | { ok: true; payload: SignedUploadPayload }
  | { ok: false; category: "invalid"; reason: MediaRejectionReason }
  | { ok: false; category: "forbidden"; reason: string }
  | { ok: false; category: "unavailable"; reason: "not_configured" };

export async function createSignedUpload(
  userId: string | Types.ObjectId,
  request: SignUploadRequest
): Promise<CreateSignedUploadResult> {
  if (!getCloudinaryCredentials()) return { ok: false, category: "unavailable", reason: "not_configured" };

  const mime = ALLOWED_MIME_TYPES[request.mimeType.toLowerCase()];
  if (!mime) return { ok: false, category: "invalid", reason: "unsupported_type" };
  if (!ALLOWED_KINDS_FOR_PURPOSE[request.purpose].includes(mime.kind)) {
    return { ok: false, category: "invalid", reason: "kind_not_allowed" };
  }
  if (request.sizeBytes > maxBytesFor(request.purpose, mime.kind)) {
    return { ok: false, category: "invalid", reason: "too_large" };
  }

  const authorization = await authorizeUploadContext(request.purpose, request.targetId, userId);
  if (!authorization.allowed) return { ok: false, category: "forbidden", reason: authorization.reason };

  const resourceType = RESOURCE_TYPE_FOR_KIND[mime.kind];
  const folder = uploadFolderFor({ purpose: request.purpose, targetId: request.targetId, uploaderId: userId });
  // Raw assets have no Cloudinary `format`, so the extension lives in the
  // public_id (also gives downloads a sensible file extension).
  const publicId = `${folder}/${randomUUID()}${resourceType === "raw" ? `.${mime.ext}` : ""}`;

  const params: Record<string, string | number> = {
    timestamp: Math.floor(Date.now() / 1000),
    public_id: publicId,
  };
  if (resourceType !== "raw") params.allowed_formats = ALLOWED_FORMATS_FOR_KIND[mime.kind].join(",");

  const signature = signUploadParams(params);
  const creds = getCloudinaryCredentials()!;

  return {
    ok: true,
    payload: {
      uploadUrl: uploadUrlFor(resourceType),
      kind: mime.kind,
      resourceType,
      fields: {
        api_key: creds.apiKey,
        timestamp: params.timestamp as number,
        signature,
        public_id: publicId,
        ...(params.allowed_formats ? { allowed_formats: params.allowed_formats as string } : {}),
      },
    },
  };
}

export function sanitizeFileName(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const base = name.split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, MAX_ATTACHMENT_FILE_NAME_LENGTH);
  return cleaned.length > 0 ? cleaned : undefined;
}

export type VerifyAssetResult = { ok: true; attachment: IAttachment } | { ok: false; reason: MediaRejectionReason };

function isPositiveFinite(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n > 0;
}

function checkAgainstPolicy(
  resource: CloudinaryResource,
  ref: UploadedAssetRef,
  purpose: UploadPurpose,
  cloudName: string
): MediaRejectionReason | null {
  const expectedResourceType = RESOURCE_TYPE_FOR_KIND[ref.kind];
  if (
    resource.public_id !== ref.publicId ||
    resource.resource_type !== expectedResourceType ||
    resource.type !== "upload" ||
    !resource.secure_url?.startsWith(`https://res.cloudinary.com/${cloudName}/`)
  ) {
    return "type_mismatch";
  }

  if (!isPositiveFinite(resource.bytes)) return "verification_failed";
  if (resource.bytes > maxBytesFor(purpose, ref.kind)) return "too_large";

  const allowedFormats = ALLOWED_FORMATS_FOR_KIND[ref.kind];
  if (ref.kind === "file") {
    const ext = ref.publicId.split(".").pop()?.toLowerCase();
    if (!ext || !allowedFormats.includes(ext)) return "unsupported_format";
  } else if (!resource.format || !allowedFormats.includes(resource.format.toLowerCase())) {
    return "unsupported_format";
  }

  if (ref.kind === "image") {
    if (!isPositiveFinite(resource.width) || !isPositiveFinite(resource.height)) return "invalid_dimensions";
    if (resource.width > MAX_IMAGE_DIMENSION || resource.height > MAX_IMAGE_DIMENSION) return "invalid_dimensions";
  }

  const maxDuration = maxDurationFor(purpose, ref.kind);
  if (maxDuration !== undefined && isPositiveFinite(resource.duration) && resource.duration > maxDuration) {
    return "too_long";
  }

  return null;
}

/**
 * Verifies ONE client-referenced asset against the expected upload context
 * and returns the attachment to persist, built only from Cloudinary's own
 * record (plus a sanitized display file name).
 */
export async function verifyUploadedAsset(ref: UploadedAssetRef, ctx: UploadContext): Promise<VerifyAssetResult> {
  const creds = getCloudinaryCredentials();
  if (!creds) return { ok: false, reason: "not_configured" };

  if (!ALLOWED_KINDS_FOR_PURPOSE[ctx.purpose].includes(ref.kind)) return { ok: false, reason: "kind_not_allowed" };
  if (ref.resourceType !== RESOURCE_TYPE_FOR_KIND[ref.kind]) return { ok: false, reason: "type_mismatch" };

  // The asset must live directly inside the folder this user would have
  // been signed for in THIS context — rejects assets from other chats,
  // groups, purposes, or users before any network call.
  const folder = uploadFolderFor(ctx);
  const leaf = ref.publicId.startsWith(`${folder}/`) ? ref.publicId.slice(folder.length + 1) : null;
  if (!leaf || !/^[A-Za-z0-9-]+(\.[a-z0-9]+)?$/.test(leaf)) return { ok: false, reason: "invalid_context" };

  let resource: CloudinaryResource;
  try {
    resource = await fetchResource(ref.publicId, ref.resourceType);
  } catch (err) {
    if (err instanceof CloudinaryNotFoundError) return { ok: false, reason: "not_found" };
    return { ok: false, reason: "verification_failed" };
  }

  const rejection = checkAgainstPolicy(resource, ref, ctx.purpose, creds.cloudName);
  if (rejection) {
    // Asset is provably inside this user's own folder (checked above), so
    // deleting it can't affect anyone else's media.
    destroyResource(ref.publicId, ref.resourceType).catch(() => {});
    return { ok: false, reason: rejection };
  }

  const attachment: IAttachment = {
    url: resource.secure_url,
    type: ref.kind,
    sizeBytes: resource.bytes,
  };
  if (isPositiveFinite(resource.width)) attachment.width = Math.round(resource.width);
  if (isPositiveFinite(resource.height)) attachment.height = Math.round(resource.height);
  if ((ref.kind === "video" || ref.kind === "audio") && isPositiveFinite(resource.duration)) {
    attachment.durationSeconds = resource.duration;
  }
  const fileName = sanitizeFileName(ref.fileName);
  if (fileName) attachment.fileName = fileName;

  // Phase C-3: voice notes.
  if (ref.voiceNote) {
    if (ref.kind !== "audio") return { ok: false, reason: "kind_not_allowed" };
    if (isPositiveFinite(resource.duration) && resource.duration > VOICE_NOTE_MAX_SECONDS + 1) {
      destroyResource(ref.publicId, ref.resourceType).catch(() => {});
      return { ok: false, reason: "too_long" };
    }
    attachment.voiceNote = true;
    const levels = (ref.waveform ?? []).filter((v) => Number.isFinite(v)).slice(0, VOICE_NOTE_WAVEFORM_POINTS);
    if (levels.length) attachment.waveform = levels.map((v) => Math.round(Math.min(100, Math.max(0, v))));
  }

  return { ok: true, attachment };
}

export type VerifyAttachmentsResult =
  | { ok: true; kind: MediaKind; attachments: IAttachment[] }
  | { ok: false; reason: MediaRejectionReason };

/**
 * Verifies a message's attachment list. All attachments on one message must
 * share a kind, because Message.type (and Chat/Group lastMessage.type) is a
 * single value.
 */
export async function verifyMessageAttachments(
  refs: UploadedAssetRef[],
  ctx: UploadContext
): Promise<VerifyAttachmentsResult> {
  if (refs.length === 0 || refs.length > MAX_ATTACHMENTS_PER_MESSAGE) return { ok: false, reason: "too_many_attachments" };
  const kind = refs[0]!.kind;
  if (refs.some((r) => r.kind !== kind)) return { ok: false, reason: "mixed_kinds" };

  const results = await Promise.all(refs.map((ref) => verifyUploadedAsset(ref, ctx)));
  const attachments: IAttachment[] = [];
  for (const result of results) {
    if (!result.ok) return { ok: false, reason: result.reason };
    attachments.push(result.attachment);
  }
  return { ok: true, kind, attachments };
}
