import { z } from "zod";
import { attachmentsSchema } from "@/validators/media";

export const createChatSchema = z.object({
  userId: z.string().length(24),
});

/**
 * Text-only (Phase 5) and media (Phase 7) messages share one schema: text
 * is optional when at least one attachment is present, required otherwise.
 * Shared with the group message route via validators/group.ts.
 */
export const sendMessageSchema = z
  .object({
    text: z.string().trim().max(4000, "Message is too long.").optional(),
    attachments: attachmentsSchema.optional(),
    /** Phase 10 — reply to a message in the same conversation. */
    replyToMessageId: z.string().regex(/^[0-9a-f]{24}$/i, "Invalid reply.").optional(),
  })
  .refine((body) => (body.text?.length ?? 0) > 0 || (body.attachments?.length ?? 0) > 0, {
    message: "Message can't be empty.",
    path: ["text"],
  });

export const typingSchema = z.object({
  isTyping: z.boolean(),
});

export const paginationQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().positive().max(100).optional(),
});
