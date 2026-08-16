import { z } from "zod";

const httpsUrlSchema = z
  .string()
  .trim()
  .url("Must be a valid URL.")
  .refine((v) => v.startsWith("https://"), "URL must use https://.");

/** All fields optional — this is a PATCH; only supplied fields are updated. */
export const updatePersonalProfileSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  bio: z.string().trim().max(160).optional(),
  avatarUrl: httpsUrlSchema.optional(),
  privacy: z
    .object({
      findByPhone: z.enum(["everyone", "contacts", "nobody"]).optional(),
      findByUsername: z.enum(["everyone", "nobody"]).optional(),
      whoCanMessage: z.enum(["everyone", "contacts", "friends"]).optional(),
      whoCanSeeLastSeen: z.enum(["everyone", "contacts", "nobody"]).optional(),
      whoCanSeeStatus: z.enum(["everyone", "contacts", "friends", "custom"]).optional(),
    })
    .partial()
    .optional(),
});

export const updateChannelProfileSchema = z.object({
  displayName: z.string().trim().min(1).max(60).optional(),
  bio: z.string().trim().max(160).optional(),
  avatarUrl: httpsUrlSchema.optional(),
  coverUrl: httpsUrlSchema.optional(),
});

export type UpdatePersonalProfileInput = z.infer<typeof updatePersonalProfileSchema>;
export type UpdateChannelProfileInput = z.infer<typeof updateChannelProfileSchema>;
