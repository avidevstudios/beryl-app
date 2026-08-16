import { z } from "zod";

export const emailSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address."),
});

export const otpVerifySchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  code: z.string().trim().length(6, "Enter the 6-digit code.").regex(/^\d{6}$/, "Code must be numeric."),
});

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, "Username must be at least 3 characters.")
  .max(24, "Username must be 24 characters or fewer.")
  .regex(/^[a-z0-9._]+$/, "Only lowercase letters, numbers, dots and underscores.");

export const completeProfileSchema = z.object({
  name: z.string().trim().min(1, "Name is required.").max(60),
  username: usernameSchema,
  bio: z.string().trim().max(160).optional(),
});

export const createChannelSchema = z.object({
  username: usernameSchema,
  displayName: z.string().trim().min(1).max(60),
  bio: z.string().trim().max(160).optional(),
});
