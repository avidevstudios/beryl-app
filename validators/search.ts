import { z } from "zod";
import { E164_REGEX, normalizePhoneNumber } from "@/lib/phone";

// Phase 8: separators (spaces, dashes, dots, parentheses) are stripped so
// "+1 (555) 123-4567" finds the same account as "+15551234567" — numbers
// are stored normalized by phone verification (lib/phone.ts).
export const phoneSearchSchema = z.object({
  phoneNumber: z
    .string()
    .transform((v) => normalizePhoneNumber(v) ?? v.trim())
    .pipe(z.string().regex(E164_REGEX, "Enter a phone number in international format, e.g. +15551234567")),
});

// Phase 8: a single leading "@" is accepted ("@john" → "john").
export const usernameSearchSchema = z.object({
  username: z
    .string()
    .trim()
    .transform((v) => v.replace(/^@/, ""))
    .pipe(
      z
        .string()
        .toLowerCase()
        .min(3)
        .max(24)
        .regex(/^[a-z0-9._]+$/, "Usernames can only contain lowercase letters, numbers, dots and underscores")
    ),
});
