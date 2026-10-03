import { z } from "zod";
import { sendMessageSchema } from "@/validators/chat";

const objectId = z.string().length(24);

// Phase 7: avatarUrl is intentionally NOT accepted on create/update any
// more — a client-supplied URL would bypass Cloudinary verification. Group
// avatars are set only through PUT /api/groups/[groupId]/avatar, which
// verifies the uploaded asset server-side (group.service.ts's
// updateGroupAvatar).
export const createGroupSchema = z.object({
  name: z.string().trim().min(1, "Group name is required.").max(100),
  description: z.string().trim().max(500).optional(),
  memberIds: z.array(objectId).max(249, "Too many members for a new group."),
});

export const updateGroupSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().max(500).optional(),
  permissions: z
    .object({
      whoCanSendMessages: z.enum(["all", "admins"]).optional(),
      whoCanChangeInfo: z.enum(["all", "admins"]).optional(),
      whoCanAddMembers: z.enum(["all", "admins"]).optional(),
      approveNewMembers: z.boolean().optional(),
    })
    .partial()
    .optional(),
});

export const addGroupMembersSchema = z.object({
  memberIds: z.array(objectId).min(1, "Select at least one person to add.").max(249),
});

/** Same body shape as a private-chat message (text and/or verified attachments). */
export const sendGroupMessageSchema = sendMessageSchema;

export const groupTypingSchema = z.object({
  isTyping: z.boolean(),
});

// Phase 12 — invite links and join requests.

export const createInviteSchema = z.object({
  expiresIn: z.enum(["1d", "7d", "never"]),
  maxUses: z.number().int().min(1, "Max uses must be at least 1.").max(1000).nullable(),
});

/** 32 random bytes, base64url. A malformed token gets the same generic answer as an unknown one. */
export const inviteTokenParamsSchema = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });

export const joinRequestParamsSchema = z.object({ groupId: objectId, userId: objectId });
