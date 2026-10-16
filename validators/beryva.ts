import { z } from "zod";
import { WALLET_NICKNAME_MAX } from "@/lib/beryva/limits";

// Phase I-3: request bodies for /api/beryva. Strict: unknown fields are refused.

export const openBeryvaSchema = z.object({ agree: z.literal(true, { errorMap: () => ({ message: "Agree to the test network notice to continue." }) }) }).strict();

export const linkNonceSchema = z.object({ address: z.string().trim().min(1).max(64) }).strict();

const nickname = z
  .string()
  .trim()
  .max(WALLET_NICKNAME_MAX, `Nicknames can be up to ${WALLET_NICKNAME_MAX} characters.`)
  .regex(/^[^<>]*$/, "Nicknames can't contain < or >.");

export const linkWalletSchema = z
  .object({
    message: z.string().min(1).max(2_000),
    // A plain wallet's signature is 65 bytes; smart-contract wallets can send longer ones.
    signature: z
      .string()
      .regex(/^0x[0-9a-fA-F]+$/, "That signature isn't valid.")
      .max(20_000),
    nickname: nickname.optional(),
  })
  .strict();

export const updateWalletSchema = z
  .object({
    nickname: nickname.nullable().optional(),
    main: z.literal(true).optional(),
  })
  .strict()
  .refine((v) => v.nickname !== undefined || v.main !== undefined, "Nothing to change.");

export const walletParamsSchema = z.object({ walletId: z.string().regex(/^[0-9a-f]{24}$/i) });
