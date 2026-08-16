import { z } from "zod";

export const phoneSearchSchema = z.object({
  phoneNumber: z
    .string()
    .trim()
    .regex(/^\+[1-9]\d{6,14}$/, "Enter a phone number in international format, e.g. +15551234567"),
});

export const usernameSearchSchema = z.object({
  username: z
    .string()
    .trim()
    .toLowerCase()
    .min(3)
    .max(24)
    .regex(/^[a-z0-9._]+$/, "Usernames can only contain lowercase letters, numbers, dots and underscores"),
});
