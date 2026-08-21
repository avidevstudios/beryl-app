import { z } from "zod";

const objectId = z.string().length(24);

export const createGroupSchema = z.object({
  name: z.string().trim().min(1, "Group name is required.").max(100),
  description: z.string().trim().max(500).optional(),
  avatarUrl: z
    .string()
    .trim()
    .url()
    .refine((v) => v.startsWith("https://"), "URL must use https://.")
    .optional(),
  memberIds: z.array(objectId).max(249, "Too many members for a new group."),
});

export const updateGroupSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().max(500).optional(),
  avatarUrl: z
    .string()
    .trim()
    .url()
    .refine((v) => v.startsWith("https://"), "URL must use https://.")
    .optional(),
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

export const sendGroupMessageSchema = z.object({
  text: z.string().trim().min(1, "Message can't be empty.").max(4000, "Message is too long."),
});

export const groupTypingSchema = z.object({
  isTyping: z.boolean(),
});
