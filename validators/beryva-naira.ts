import { z } from "zod";
import { parseNaira } from "@/lib/beryva/naira/money";

// Phase I-7: request bodies and queries for /api/beryva/naira. Strict: unknown fields are refused.

const idempotencyKey = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/, "That request isn't valid.");
const username = z.string().trim().regex(/^@?[A-Za-z0-9._]{3,24}$/, "Enter a Beryl username, like @ada.");
const note = z
  .string()
  .trim()
  .max(80, "Notes can be up to 80 characters.")
  .regex(/^[^<>]*$/, "Notes can't contain < or >.")
  .optional();
/** "1500" or "1,500.50" → kobo. */
const nairaAmount = z.string().trim().max(24).transform((value, ctx) => {
  const parsed = parseNaira(value);
  if (!parsed.ok) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: parsed.message });
    return z.NEVER;
  }
  return parsed.kobo;
});
const name = (label: string) =>
  z
    .string()
    .trim()
    .min(1, `Enter your ${label}.`)
    .max(60, `Your ${label} can be up to 60 characters.`)
    .regex(/^[\p{L}][\p{L}' .-]*$/u, `Your ${label} can only have letters, spaces, apostrophes and hyphens.`);
const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/, "That file couldn't be read. Pick it again.");

export const nairaTransferSchema = z.object({ idempotencyKey, username, amount: nairaAmount, note }).strict();

export const nairaPayoutSchema = z
  .object({
    idempotencyKey,
    bankCode: z.string().regex(/^\d{3,6}$/, "Pick a bank from the list."),
    accountNumber: z.string().regex(/^\d{10}$/, "Account numbers have 10 digits."),
    amount: nairaAmount,
    note,
  })
  .strict();

export const nairaResolveQuerySchema = z
  .object({
    bankCode: z.string().regex(/^\d{3,6}$/, "Pick a bank from the list."),
    accountNumber: z.string().regex(/^\d{10}$/, "Account numbers have 10 digits."),
  })
  .strict();

export const nairaRecipientQuerySchema = z.object({ username }).strict();

export const nairaOpParamsSchema = z.object({ opId: z.string().regex(/^[0-9a-f]{24}$/i) });

export const nairaIdentitySchema = z
  .object({
    method: z.enum(["bvn", "nin"]),
    number: z.string().regex(/^\d{11}$/, "BVNs and NINs have 11 digits."),
    firstName: name("first name"),
    lastName: name("last name"),
    middleName: name("middle name").optional().or(z.literal("").transform(() => undefined)),
    dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter your date of birth."),
    selfieSha256: sha256Hex,
  })
  .strict();

export const nairaAddressSchema = z
  .object({
    line1: z.string().trim().min(5, "Enter your street address.").max(120).regex(/^[^<>]*$/, "Addresses can't contain < or >."),
    city: z.string().trim().min(2, "Enter your city or town.").max(60).regex(/^[^<>]*$/),
    state: z.string().trim().min(2, "Pick your state.").max(40).regex(/^[^<>]*$/),
    documentSha256: sha256Hex,
  })
  .strict();

const tradeBase = {
  side: z.enum(["buy", "sell"]),
  asset: z.enum(["USDC", "BTC"]),
  /** Buy: naira to spend. Sell: coins to sell. */
  amount: z.string().trim().min(1, "Enter an amount.").max(40),
};
export const nairaQuoteQuerySchema = z.object(tradeBase).strict();
export const nairaTradeSchema = z.object({ ...tradeBase, idempotencyKey }).strict();

export const nairaStatementQuerySchema = z
  .object({
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a start date."),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick an end date."),
    format: z.enum(["csv", "pdf"]),
  })
  .strict();

export const nairaSimulateDepositSchema = z
  .object({
    amount: nairaAmount,
    senderName: z.string().trim().min(2).max(60).regex(/^[\p{L}][\p{L}' .-]*$/u, "Use letters for the sender's name."),
  })
  .strict();
