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

// Phase 8 — phone verification. The raw input is normalized to E.164 by
// phone-verification.service.ts (lib/phone.ts), which reports invalid_phone.
export const phoneVerificationRequestSchema = z.object({
  phoneNumber: z.string().trim().min(1, "Enter your phone number.").max(32),
});

export const phoneVerificationConfirmSchema = z.object({
  phoneNumber: z.string().trim().min(1).max(32),
  code: z.string().trim().length(6, "Enter the 6-digit code.").regex(/^\d{6}$/, "Code must be numeric."),
});
