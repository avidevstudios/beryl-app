import { z } from "zod";

// Phase 11 — unified chats list + notifications request shapes.

const objectId = z.string().regex(/^[0-9a-f]{24}$/i, "Invalid id.");

export const inboxQuerySchema = z.object({
  filter: z.enum(["all", "unread", "groups"]).default("all"),
  q: z.string().trim().max(60).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().positive().max(50).optional(),
});

export const muteSchema = z.object({
  muted: z.boolean(),
});

export const notificationsQuerySchema = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().positive().max(50).optional(),
});

export const notificationIdParamsSchema = z.object({ notificationId: objectId });
