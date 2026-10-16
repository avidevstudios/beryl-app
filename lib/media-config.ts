/**
 * Single source of truth for Phase 7 media limits and allow-lists. Imported
 * by BOTH the server (signing + verification in media.service.ts) and the
 * client (pre-upload validation in lib/media-upload.ts) — so it must stay
 * free of server-only imports (mongoose, cloudinary SDK, next/headers).
 *
 * The client-side checks are UX only; the server re-checks everything
 * against what Cloudinary reports about the stored asset, never against
 * what the client claims.
 */

export type MediaKind = "image" | "video" | "audio" | "file";

export const MEDIA_KINDS: readonly MediaKind[] = ["image", "video", "audio", "file"] as const;

/** Cloudinary resource_type each kind is uploaded as. Audio is stored under "video" — Cloudinary has no separate audio resource type. */
export type CloudinaryResourceType = "image" | "video" | "raw";

export const RESOURCE_TYPE_FOR_KIND: Record<MediaKind, CloudinaryResourceType> = {
  image: "image",
  video: "video",
  audio: "video",
  file: "raw",
};

const MB = 1024 * 1024;

export const MAX_BYTES_FOR_KIND: Record<MediaKind, number> = {
  image: 10 * MB,
  video: 100 * MB,
  audio: 25 * MB,
  file: 10 * MB,
};

/** Longest edge allowed for an image, in pixels. */
export const MAX_IMAGE_DIMENSION = 12000;

/** Max playback length, enforced only when Cloudinary reports a duration for the asset. */
export const MAX_DURATION_SECONDS_FOR_KIND: Partial<Record<MediaKind, number>> = {
  video: 10 * 60,
  audio: 30 * 60,
};

/**
 * Allowed MIME types → (kind, canonical extension). The extension is also
 * the Cloudinary `format` for image/video/audio assets, and is appended to
 * the public_id for raw ("file") uploads, since Cloudinary reports no
 * format for raw assets.
 */
export const ALLOWED_MIME_TYPES: Record<string, { kind: MediaKind; ext: string }> = {
  "image/jpeg": { kind: "image", ext: "jpg" },
  "image/png": { kind: "image", ext: "png" },
  "image/gif": { kind: "image", ext: "gif" },
  "image/webp": { kind: "image", ext: "webp" },

  "video/mp4": { kind: "video", ext: "mp4" },
  "video/webm": { kind: "video", ext: "webm" },
  "video/quicktime": { kind: "video", ext: "mov" },

  "audio/mpeg": { kind: "audio", ext: "mp3" },
  "audio/mp4": { kind: "audio", ext: "m4a" },
  "audio/x-m4a": { kind: "audio", ext: "m4a" },
  "audio/aac": { kind: "audio", ext: "aac" },
  "audio/ogg": { kind: "audio", ext: "ogg" },
  "audio/wav": { kind: "audio", ext: "wav" },
  // Phase C-3: what browsers record voice notes as (Chrome and Firefox: webm/opus).
  "audio/webm": { kind: "audio", ext: "webm" },
  "audio/x-wav": { kind: "audio", ext: "wav" },

  "application/pdf": { kind: "file", ext: "pdf" },
  "text/plain": { kind: "file", ext: "txt" },
  "text/csv": { kind: "file", ext: "csv" },
  "application/zip": { kind: "file", ext: "zip" },
  "application/x-zip-compressed": { kind: "file", ext: "zip" },
  "application/msword": { kind: "file", ext: "doc" },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": { kind: "file", ext: "docx" },
  "application/vnd.ms-excel": { kind: "file", ext: "xls" },
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": { kind: "file", ext: "xlsx" },
  "application/vnd.ms-powerpoint": { kind: "file", ext: "ppt" },
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": { kind: "file", ext: "pptx" },
};

/**
 * Cloudinary names some audio containers differently from their file extension
 * (Safari's voice notes are .m4a in an "mp4" container; opus in webm can come
 * back as "opus"). Accepted as audio on top of the extensions above.
 */
const EXTRA_AUDIO_FORMATS = ["mp4", "opus", "weba"];

/** Formats (image/video/audio) or public_id extensions (file) accepted for each kind — derived from ALLOWED_MIME_TYPES so the two can't drift apart. */
export const ALLOWED_FORMATS_FOR_KIND: Record<MediaKind, string[]> = MEDIA_KINDS.reduce(
  (acc, kind) => {
    acc[kind] = Array.from(
      new Set([
        ...Object.values(ALLOWED_MIME_TYPES)
          .filter((entry) => entry.kind === kind)
          .map((entry) => entry.ext),
        ...(kind === "audio" ? EXTRA_AUDIO_FORMATS : []),
      ])
    );
    return acc;
  },
  {} as Record<MediaKind, string[]>
);

/**
 * All attachments on one message must share a kind, since Message.type is
 * a single value (see server/services/media.service.ts). The composer UI
 * currently sends one attachment per message; the server accepts up to this.
 */
export const MAX_ATTACHMENTS_PER_MESSAGE = 4;

export const MAX_ATTACHMENT_FILE_NAME_LENGTH = 255;

/** Group avatar — images only, tighter size cap than a chat image. */
export const GROUP_AVATAR_MAX_BYTES = 5 * MB;

/** Phase 13a — status photos and videos: a tighter video cap, and at most 60 s of video. */
export const STATUS_VIDEO_MAX_BYTES = 50 * MB;
export const STATUS_VIDEO_MAX_SECONDS = 60;

/** Phase 13b — channel videos: at most 3 minutes, same 100 MB cap as other videos. */
export const CHANNEL_VIDEO_MAX_SECONDS = 3 * 60;

/** Phase C-2: a community post's video is short, at most two minutes (lib/community-config.ts). */
export const COMMUNITY_POST_VIDEO_MAX_SECONDS = 2 * 60;

/** Phase 14 — your profile photo and your channel's photo: images only, same 5 MB cap as a group photo. */
export const PROFILE_PHOTO_MAX_BYTES = 5 * MB;

export type UploadPurpose =
  | "chat_message"
  | "group_message"
  | "group_avatar"
  | "status"
  | "channel_video"
  | "channel_post_photo"
  | "community_image"
  | "community_post_media"
  | "profile_photo"
  | "channel_photo";

/** Which kinds each upload purpose may produce. */
export const ALLOWED_KINDS_FOR_PURPOSE: Record<UploadPurpose, readonly MediaKind[]> = {
  chat_message: MEDIA_KINDS,
  group_message: MEDIA_KINDS,
  group_avatar: ["image"],
  status: ["image", "video"],
  channel_video: ["video"],
  // Phase C-1: the photos of a photo post (1 to 10 per post).
  channel_post_photo: ["image"],
  // Phase C-2: a community's banner and avatar (its owner), and photos or a short video in a community post (its members).
  community_image: ["image"],
  community_post_media: ["image", "video"],
  profile_photo: ["image"],
  channel_photo: ["image"],
};

export function maxBytesFor(purpose: UploadPurpose, kind: MediaKind): number {
  if (purpose === "group_avatar") return Math.min(GROUP_AVATAR_MAX_BYTES, MAX_BYTES_FOR_KIND[kind]);
  if (purpose === "profile_photo" || purpose === "channel_photo" || purpose === "community_image") return Math.min(PROFILE_PHOTO_MAX_BYTES, MAX_BYTES_FOR_KIND[kind]);
  if (purpose === "status" && kind === "video") return STATUS_VIDEO_MAX_BYTES;
  return MAX_BYTES_FOR_KIND[kind];
}

/** Max playback length for a purpose — enforced only when Cloudinary reports a duration. */
export function maxDurationFor(purpose: UploadPurpose, kind: MediaKind): number | undefined {
  if (purpose === "status" && kind === "video") return STATUS_VIDEO_MAX_SECONDS;
  if (purpose === "channel_video" && kind === "video") return CHANNEL_VIDEO_MAX_SECONDS;
  if (purpose === "community_post_media" && kind === "video") return COMMUNITY_POST_VIDEO_MAX_SECONDS;
  return MAX_DURATION_SECONDS_FOR_KIND[kind];
}

/** Short human label for a media message with no text — used in chat/group list previews and pending bubbles. */
export const MEDIA_KIND_LABELS: Record<MediaKind, string> = {
  image: "📷 Photo",
  video: "🎬 Video",
  audio: "🎵 Audio",
  file: "📄 File",
};

export function isMediaKind(value: string): value is MediaKind {
  return (MEDIA_KINDS as readonly string[]).includes(value);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < MB) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / MB).toFixed(1)} MB`;
}

/** Phase C-3: voice notes in chats. At most 5 minutes; the waveform is a short list of levels drawn by the bubble. */
export const VOICE_NOTE_MAX_SECONDS = 5 * 60;
export const VOICE_NOTE_WAVEFORM_POINTS = 48;
