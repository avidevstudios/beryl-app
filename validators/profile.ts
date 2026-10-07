import { z } from "zod";
import { NOTIFICATION_PREF_KEYS } from "@/lib/notification-prefs";

/**
 * All fields optional — this is a PATCH; only supplied fields are updated.
 * Strict: unknown keys are rejected. Phase 14: photos are no longer set by
 * URL here — only through a verified upload (PUT /api/profile/photo), and
 * only the privacy settings the server enforces can be changed
 * (findByUsername was never enforced and is left out).
 */
export const updatePersonalProfileSchema = z
  .object({
    name: z.string().trim().min(1, "Enter your name.").max(60).optional(),
    bio: z.string().trim().max(160).optional(),
    privacy: z
      .object({
        findByPhone: z.enum(["everyone", "contacts", "nobody"]).optional(),
        whoCanMessage: z.enum(["everyone", "contacts", "friends"]).optional(),
        whoCanSeeLastSeen: z.enum(["everyone", "contacts", "nobody"]).optional(),
        // The default audience for a new status: friends, or followers ("everyone").
        whoCanSeeStatus: z.enum(["everyone", "friends"]).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export const updateChannelProfileSchema = z
  .object({
    displayName: z.string().trim().min(1).max(60).optional(),
    bio: z.string().trim().max(160).optional(),
  })
  .strict();

/** Phase 14 — Settings → Notifications. */
export const updateNotificationPrefsSchema = z
  .object(Object.fromEntries(NOTIFICATION_PREF_KEYS.map((key) => [key, z.boolean().optional()])) as Record<(typeof NOTIFICATION_PREF_KEYS)[number], z.ZodOptional<z.ZodBoolean>>)
  .strict();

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
