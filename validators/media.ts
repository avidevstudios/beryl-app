import { z } from "zod";
import { MAX_ATTACHMENTS_PER_MESSAGE, MAX_ATTACHMENT_FILE_NAME_LENGTH, VOICE_NOTE_WAVEFORM_POINTS } from "@/lib/media-config";

const objectId = z.string().length(24);

export const uploadPurposeSchema = z.enum([
  "chat_message",
  "group_message",
  "group_avatar",
  "status",
  "channel_video",
  "channel_post_photo",
  "community_image",
  "community_post_media",
  "profile_photo",
  "channel_photo",
]);

export const signUploadSchema = z.object({
  purpose: uploadPurposeSchema,
  targetId: objectId,
  mimeType: z.string().trim().min(1).max(200),
  sizeBytes: z.number().int().positive(),
});

/**
 * Only an asset REFERENCE is accepted from the client — never a URL, size,
 * dimensions or duration. Everything persisted is read back from Cloudinary
 * by server/services/media.service.ts's verifyUploadedAsset.
 */
export const uploadedAssetRefSchema = z.object({
  publicId: z
    .string()
    .trim()
    .min(1)
    .max(300)
    .regex(/^[A-Za-z0-9_\-/.]+$/, "Invalid asset id."),
  resourceType: z.enum(["image", "video", "raw"]),
  kind: z.enum(["image", "video", "audio", "file"]),
  fileName: z.string().max(MAX_ATTACHMENT_FILE_NAME_LENGTH * 2).optional(),
  // Phase C-3: voice notes.
  voiceNote: z.boolean().optional(),
  waveform: z.array(z.number().min(0).max(100)).max(VOICE_NOTE_WAVEFORM_POINTS).optional(),
});

export const attachmentsSchema = z
  .array(uploadedAssetRefSchema)
  .max(MAX_ATTACHMENTS_PER_MESSAGE, `You can attach at most ${MAX_ATTACHMENTS_PER_MESSAGE} files.`);

export const groupAvatarSchema = z.object({
  asset: uploadedAssetRefSchema,
});

/** Phase 14 — PUT /api/profile/photo and /api/channel/photo. */
export const photoUploadSchema = z.object({
  asset: uploadedAssetRefSchema,
});
