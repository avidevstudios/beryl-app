import { z } from "zod";
import { uploadedAssetRefSchema } from "@/validators/media";
import { songChoiceSchema } from "@/validators/song";
import { MAX_PHOTOS_PER_POST, MAX_REPORT_DETAILS_LENGTH, MAX_VIDEO_CAPTION_LENGTH, MAX_VIDEO_COMMENT_LENGTH, REPORT_REASONS } from "@/lib/channel-config";

// Phase 13b — channel videos.

const objectId = z.string().length(24);

const captionSchema = z.string().max(MAX_VIDEO_CAPTION_LENGTH, `Keep the caption under ${MAX_VIDEO_CAPTION_LENGTH} characters.`).optional();

/** Phase C-1: a post is a video (`media`) or 1 to 10 photos (`photos`), never both. */
export const postVideoSchema = z
  .object({
    media: uploadedAssetRefSchema.optional(),
    photos: z
      .array(uploadedAssetRefSchema)
      .min(1, "Add at least one photo.")
      .max(MAX_PHOTOS_PER_POST, `A post can have up to ${MAX_PHOTOS_PER_POST} photos.`)
      .optional(),
    caption: captionSchema,
    /** Phase C-3: a song from the library, mixed in at playback. */
    song: songChoiceSchema.optional(),
  })
  .refine((body) => (body.media ? 1 : 0) + (body.photos ? 1 : 0) === 1, { message: "Add a video or photos." });

export const updateVideoSchema = z.object({
  caption: z.string().max(MAX_VIDEO_CAPTION_LENGTH, `Keep the caption under ${MAX_VIDEO_CAPTION_LENGTH} characters.`),
});

export const videoParamsSchema = z.object({ videoId: objectId });
export const videoCommentParamsSchema = z.object({ videoId: objectId, commentId: objectId });

export const videoCommentSchema = z.object({
  text: z.string().trim().min(1, "Write a comment.").max(MAX_VIDEO_COMMENT_LENGTH, `Keep it under ${MAX_VIDEO_COMMENT_LENGTH} characters.`),
});

export const videoFeedQuerySchema = z.object({
  tab: z.enum(["following", "explore"]).default("explore"),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(30).optional(),
});

export const pageQuerySchema = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(30).optional(),
});

/** Phase C-1: Report on the "..." menu. */
export const reportPostSchema = z.object({
  reason: z.enum(REPORT_REASONS.map((r) => r.value) as [string, ...string[]]),
  details: z.string().trim().max(MAX_REPORT_DETAILS_LENGTH, `Keep it under ${MAX_REPORT_DETAILS_LENGTH} characters.`).optional(),
});
