import { z } from "zod";
import { SONG_CLIP_MAX_SECONDS, SONG_CLIP_MIN_SECONDS } from "@/lib/song-config";

// Phase C-3: a song on a post or status, and song search.

export const songChoiceSchema = z.object({
  songId: z.string().regex(/^[0-9a-f]{24}$/i, "Choose a song from the library."),
  startSeconds: z.number().min(0).max(60 * 60),
  clipSeconds: z
    .number()
    .min(SONG_CLIP_MIN_SECONDS, `Clips are ${SONG_CLIP_MIN_SECONDS} to ${SONG_CLIP_MAX_SECONDS} seconds.`)
    .max(SONG_CLIP_MAX_SECONDS, `Clips are ${SONG_CLIP_MIN_SECONDS} to ${SONG_CLIP_MAX_SECONDS} seconds.`),
  songVolume: z.number().min(0).max(1),
  originalVolume: z.number().min(0).max(1),
});

export const songSearchQuerySchema = z.object({
  q: z.string().trim().max(80).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

export const songParamsSchema = z.object({ songId: z.string().regex(/^[0-9a-f]{24}$/i) });
