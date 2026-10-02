import { z } from "zod";
import { MAX_FORWARD_TARGETS, QUICK_REACTIONS } from "@/lib/message-actions-config";

// Phase 10 — message action request bodies. Every rule beyond shape
// (ownership, time windows, admin rights, blocks) is enforced in
// server/services/message-actions.service.ts.

const objectId = z.string().regex(/^[0-9a-f]{24}$/i, "Invalid id.");

export const messageIdParamsSchema = z.object({ messageId: objectId });

/** Edited text. Empty is only accepted for captions — the service rejects an empty text message. */
export const editMessageSchema = z.object({
  text: z.string().trim().max(4000, "Message is too long."),
});

export const deleteMessageQuerySchema = z.object({
  for: z.enum(["me", "everyone"]),
});

export const reactionSchema = z.object({
  emoji: z.enum(QUICK_REACTIONS),
});

export const forwardMessageSchema = z.object({
  targets: z
    .array(z.object({ kind: z.enum(["chat", "group"]), id: objectId }))
    .min(1, "Choose at least one chat or group.")
    .max(MAX_FORWARD_TARGETS, `You can forward to at most ${MAX_FORWARD_TARGETS} chats at once.`),
});

export const markDeliveredSchema = z.object({
  messageIds: z.array(objectId).min(1).max(100),
});
