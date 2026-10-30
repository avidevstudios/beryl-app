import { z } from "zod";

/** Phase W-2: creator tips and paid posts. The services check everything again. */
const objectId = z.string().regex(/^[a-f0-9]{24}$/i, "That isn't valid.");
const idempotencyKey = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);
const chain = z.enum(["solana", "sepolia"]);
const asset = z.enum(["SOL", "ETH", "USDC"]);
const amount = z.string().trim().min(1).max(40);
const method = z.enum(["beryva", "external"]);
const wallet = z.string().trim().max(64).optional();

export const creatorPaymentSchema = z
  .object({
    kind: z.enum(["tip", "purchase"]),
    target: z.object({ type: z.enum(["channel_post", "community_post", "profile"]), id: objectId }).strict(),
    chain: chain.optional(),
    asset: asset.optional(),
    amount: amount.optional(),
    note: z.string().max(140, "A note has up to 140 characters.").optional(),
    method,
    wallet,
    idempotencyKey,
  })
  .strict();

export const creatorHashSchema = z.object({ hash: z.string().trim().min(10).max(100) }).strict();

export const makePaidSchema = z
  .object({
    postType: z.enum(["channel_post", "community_post"]),
    postId: objectId,
    chain,
    asset,
    price: amount,
    method,
    wallet,
    idempotencyKey,
  })
  .strict();

export const changePaidSchema = z
  .object({
    price: amount.optional(),
    open: z.boolean().optional(),
    method,
    wallet,
    idempotencyKey,
  })
  .strict()
  .refine((v) => (v.price === undefined) !== (v.open === undefined), "Change the price, or open or close sales.");

export const creatorOptionsSchema = z.object({ type: z.enum(["channel_post", "community_post", "profile"]), id: objectId }).strict();
