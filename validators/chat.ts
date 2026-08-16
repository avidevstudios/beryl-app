import { z } from "zod";

export const createChatSchema = z.object({
  userId: z.string().length(24),
});

export const sendMessageSchema = z.object({
  text: z.string().trim().min(1, "Message can't be empty.").max(4000, "Message is too long."),
});

export const typingSchema = z.object({
  isTyping: z.boolean(),
});

export const paginationQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().positive().max(100).optional(),
});
