import { z } from "zod";
import { uploadedAssetRefSchema } from "@/validators/media";
import { songChoiceSchema } from "@/validators/song";
import { MAX_STATUS_AUDIENCE, MAX_STATUS_REPLY_LENGTH, MAX_STATUS_TEXT_LENGTH, STATUS_BACKGROUNDS } from "@/lib/status-config";

// Phase 13a — status.

const objectId = z.string().length(24);

export const createStatusSchema = z
  .object({
    type: z.enum(["text", "image", "video"]),
    text: z.string().max(MAX_STATUS_TEXT_LENGTH, `Keep it under ${MAX_STATUS_TEXT_LENGTH} characters.`).optional(),
    backgroundColor: z.enum(STATUS_BACKGROUNDS).optional(),
    media: uploadedAssetRefSchema.optional(),
    audience: z.enum(["friends", "followers", "custom"]).optional(),
    audienceIds: z.array(objectId).max(MAX_STATUS_AUDIENCE).optional(),
    /** Phase C-3: photo and video statuses can have a song. */
    song: songChoiceSchema.optional(),
  })
  .refine((v) => !(v.type === "text" && v.song), { message: "Songs go on photo and video statuses." })
  .refine((v) => (v.type === "text" ? Boolean(v.text?.trim()) && !v.media : Boolean(v.media)), {
    message: "A text status needs text; a photo or video status needs the uploaded file.",
  })
  .refine((v) => v.audience !== "custom" || (v.audienceIds?.length ?? 0) > 0, {
    message: "Choose at least one friend.",
  });

export const statusParamsSchema = z.object({ statusId: objectId });

export const statusReplySchema = z.object({
  text: z.string().trim().min(1, "Write a reply.").max(MAX_STATUS_REPLY_LENGTH),
});
