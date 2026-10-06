import { z } from "zod";
import { uploadedAssetRefSchema } from "@/validators/media";
import { MAX_VIDEO_CAPTION_LENGTH, MAX_VIDEO_COMMENT_LENGTH } from "@/lib/channel-config";

// Phase 13b — channel videos.

const objectId = z.string().length(24);

export const postVideoSchema = z.object({
  media: uploadedAssetRefSchema,
  caption: z.string().max(MAX_VIDEO_CAPTION_LENGTH, `Keep the caption under ${MAX_VIDEO_CAPTION_LENGTH} characters.`).optional(),
});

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
