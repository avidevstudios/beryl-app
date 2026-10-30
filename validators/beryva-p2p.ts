import { z } from "zod";
import { CHAT_MAX, PAYMENT_WINDOWS, TERMS_MAX } from "@/lib/beryva/p2p/config";

/** Phase I-8: the P2P market. The services check everything again. */
const objectId = z.string().regex(/^[a-f0-9]{24}$/i, "That isn't valid.");
const idempotencyKey = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);
const chain = z.enum(["solana", "sepolia"]);
const asset = z.enum(["SOL", "ETH", "USDC"]);
const method = z.enum(["bank", "naira_balance"]);
const wallet = z.object({ source: z.enum(["beryva", "external"]), address: z.string().trim().max(64).optional() }).strict();
// Kobo.
const naira = z.number().int().positive().max(100_000_000_00);

const adFields = {
  side: z.enum(["sell", "buy"]),
  chain,
  asset,
  priceType: z.enum(["fixed", "floating"]),
  price: z.string().trim().max(20).optional(),
  marginPercent: z.number().min(-20).max(20).optional(),
  minNgn: naira,
  maxNgn: naira,
  methods: z.array(method).min(1, "Pick at least one way to pay.").max(2),
  bank: z.object({ bankCode: z.string().trim().regex(/^\d{3,6}$/), accountNumber: z.string().trim().regex(/^\d{10}$/, "An account number has 10 digits.") }).strict().optional(),
  windowMinutes: z.number().int().refine((n) => (PAYMENT_WINDOWS as readonly number[]).includes(n), "Pick 15, 30 or 60 minutes."),
  terms: z.string().max(TERMS_MAX, `Terms have up to ${TERMS_MAX} characters.`).optional(),
  wallet,
};

export const createAdSchema = z.object(adFields).strict();

export const updateAdSchema = z
  .object({ ...adFields, status: z.enum(["active", "paused", "deleted"]) })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Change something.");

export const marketSchema = z
  .object({
    want: z.enum(["buy", "sell"]).default("buy"),
    chain: chain.optional(),
    asset: asset.optional(),
    amount: z.coerce.number().int().positive().max(1_000_000_000).optional(),
    method: method.optional(),
  })
  .strict();

export const openOrderSchema = z.object({ adId: objectId, naira, method, wallet, idempotencyKey }).strict();

export const orderStepSchema = z.object({ action: z.enum(["fund", "mark_paid", "dispute", "release", "refund", "cancel"]), idempotencyKey }).strict();

export const orderHashSchema = z.object({ hash: z.string().trim().min(10).max(100) }).strict();

export const payNairaSchema = z.object({ idempotencyKey }).strict();

export const chatSchema = z.object({ text: z.string().trim().min(1, "Write a message.").max(CHAT_MAX, `A message has up to ${CHAT_MAX} characters.`) }).strict();

export const rateSchema = z.object({ good: z.boolean() }).strict();
