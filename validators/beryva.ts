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

// Phase I-4: the in-app wallet and the Beryva lock. Strict too; the
// services check every value again (shapes, signatures, challenges).
const b64u = (max: number) => z.string().regex(/^[A-Za-z0-9_-]+$/).max(max);
const objectId = z.string().regex(/^[0-9a-f]{24}$/i);
const deviceId = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
const hexSig = z.string().regex(/^[0-9a-f]{128}$/);
const addresses = z.object({ evm: z.string().max(42), sol: z.string().max(44), btc: z.string().max(62) }).strict();

// Phase I-5: "gate" (seal this device's passkey gate) and "btc_change" (register the Bitcoin change address).
export const keyChallengeSchema = z
  .object({ purpose: z.enum(["pin", "device", "setup", "gate", "btc_change"]), deviceId: deviceId.optional() })
  .strict()
  .refine((v) => v.purpose === "device" || v.purpose === "btc_change" || v.deviceId, "deviceId is required.");

export const pinEvaluateSchema = z
  .object({
    deviceId,
    challengeId: objectId,
    blinded: b64u(64),
    intent: z.enum(["unlock", "show_phrase", "change_pin", "add_passkey", "new_pin", "send"]),
    signature: b64u(200),
    // Phase I-5: the send a "send" PIN confirms.
    sendId: objectId.optional(),
  })
  .strict()
  .refine((v) => v.intent !== "send" || v.sendId, "sendId is required.");

export const pinFailedSchema = z.object({ deviceId, proofChallengeId: objectId.optional() }).strict();

export const lockProofSchema = z.object({ challengeId: objectId, signature: hexSig }).strict();

export const setupSchema = z
  .object({
    deviceId,
    challengeId: objectId,
    lockProofPublicKey: z.string().regex(/^0[23][0-9a-f]{64}$/),
    lockProof: hexSig,
    deviceSignature: b64u(200),
    addresses,
    phraseChecked: z.literal(true),
  })
  .strict();

export const registerDeviceSchema = z
  .object({
    mode: z.enum(["setup", "add"]),
    deviceId,
    signingPublicKey: b64u(200),
    challengeId: objectId,
    deviceSignature: b64u(200),
    lockProof: hexSig.optional(),
    method: z.enum(["passkey", "phrase"]).optional(),
    addresses: addresses.optional(),
    replacesDeviceId: deviceId.optional(),
  })
  .strict();

export const passkeyOptionsSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("register") }).strict(),
  z
    .object({
      kind: z.literal("authenticate"),
      intent: z.enum(["unlock", "show_phrase", "change_pin", "add_device", "add_passkey", "send"]),
      deviceId: deviceId.optional(),
      sendId: objectId.optional(),
    })
    .strict(),
]);

// WebAuthn responses: checked in full by @simplewebauthn/server; here only their outline.
const webauthnBase = {
  id: b64u(1_400),
  rawId: b64u(1_400),
  type: z.literal("public-key"),
  authenticatorAttachment: z.enum(["platform", "cross-platform"]).optional(),
  clientExtensionResults: z.object({}).passthrough().optional(),
};

export const passkeyRegisterSchema = z
  .object({
    challengeId: objectId,
    label: z.string().trim().max(60).optional(),
    slot: z.object({ v: z.literal(1), iv: b64u(16), ct: b64u(64) }).strict().nullable(),
    response: z
      .object({
        ...webauthnBase,
        response: z
          .object({ clientDataJSON: b64u(4_000), attestationObject: b64u(20_000), transports: z.array(z.string().max(20)).max(8).optional() })
          .passthrough(),
      })
      .strict(),
  })
  .strict();

const assertion = z
  .object({
    ...webauthnBase,
    response: z.object({ clientDataJSON: b64u(4_000), authenticatorData: b64u(4_000), signature: b64u(2_000), userHandle: b64u(200).optional() }).strict(),
  })
  .strict();

export const passkeyAuthenticateSchema = z.object({ challengeId: objectId, response: assertion }).strict();

// Phase I-5: the passkey gate (a passkey without PRF confirms sends on this device).
export const gateSealSchema = z
  .object({ mode: z.literal("seal"), deviceId, challengeId: objectId, blinded: b64u(64), deviceSignature: b64u(200), lockProof: hexSig })
  .strict();
export const gateOpenSchema = z
  .object({ mode: z.literal("open"), deviceId, challengeId: objectId, blinded: b64u(64), deviceSignature: b64u(200), response: assertion })
  .strict();
export const gateSchema = z.discriminatedUnion("mode", [gateSealSchema, gateOpenSchema]);

export const btcChangeSchema = z
  .object({ challengeId: objectId, lockProof: hexSig, address: z.string().regex(/^tb1q[02-9ac-hj-np-z]{38}$/) })
  .strict();

// Phase I-5: sends, history and settings.
const assetKey = z.enum(["ETH", "USDC", "SOL", "BTC"]);
export const sendDraftSchema = z
  .object({
    idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/, "That request isn't valid."),
    asset: assetKey,
    linkedWalletId: objectId.optional(),
    to: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("address"), value: z.string().trim().min(1).max(120) }).strict(),
      z.object({ kind: z.literal("username"), value: z.string().trim().regex(/^@?[A-Za-z0-9._]{3,24}$/, "Enter a valid @username.") }).strict(),
      z.object({ kind: z.literal("user"), userId: objectId }).strict(),
      // Phase W-1: a Beryl name (name.beryl), resolved on Solana devnet.
      z.object({ kind: z.literal("name"), value: z.string().trim().regex(/^[A-Za-z0-9-]{3,32}\.beryl$/i, "Enter a name like avidevstudios.beryl.") }).strict(),
    ]),
    amount: z.union([z.literal("max"), z.string().trim().regex(/^\d{1,30}(\.\d{1,18})?$/, "Enter an amount like 1.5.")]),
    btcSpeed: z.enum(["slow", "normal", "fast"]).optional(),
    chat: z
      .object({ chatId: objectId.optional(), groupId: objectId.optional() })
      .strict()
      .refine((v) => Boolean(v.chatId) !== Boolean(v.groupId), "Pick one chat.")
      .optional(),
  })
  .strict();

export const sendSubmitSchema = z.object({ signed: z.string().min(10).max(200_000).regex(/^[A-Za-z0-9+/=x]+$/) }).strict();
export const sendExternalSchema = z.object({ hash: z.string().regex(/^0x[0-9a-fA-F]{64}$/) }).strict();
export const sendParamsSchema = z.object({ sendId: objectId });
export const transferParamsSchema = z.object({ transferId: objectId });
export const historyQuerySchema = z
  .object({
    // Phase I-7: NGN lists naira only.
    asset: z.enum(["ETH", "USDC", "SOL", "BTC", "NGN"]).optional(),
    direction: z.enum(["in", "out"]).optional(),
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
  })
  .strict();
export const recipientQuerySchema = z.object({ username: z.string().trim().regex(/^@?[A-Za-z0-9._]{3,24}$/), asset: assetKey }).strict();
export const sendSettingsSchema = z.object({ sendByUsername: z.boolean() }).strict();
export const inviteSchema = z
  .object({ chatId: objectId.optional(), groupId: objectId.optional() })
  .strict()
  .refine((v) => Boolean(v.chatId) !== Boolean(v.groupId), "Pick one chat.");

export const startOverSchema = z.object({ code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code from the email.") }).strict();

export const keyDeviceParamsSchema = z.object({ deviceId });
export const passkeyParamsSchema = z.object({ passkeyId: objectId });

// Phase I-6: prices and charts.
export const chartParamsSchema = z.object({ asset: z.string().transform((v) => v.toUpperCase()).pipe(assetKey) });
export const chartQuerySchema = z.object({ range: z.enum(["24h", "7d", "1m", "1y"]) }).strict();

// Phase I-6: Beryva Swap (ETH and test USDC).
const swapAsset = z.enum(["ETH", "USDC"]);
const swapAmount = z.string().trim().regex(/^\d{1,30}(\.\d{1,18})?$/, "Enter an amount like 0.05.");
const idempotencyKey = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/, "That request isn't valid.");
export const swapQuoteSchema = z
  .object({
    from: swapAsset,
    amount: swapAmount,
    slippageBps: z.coerce.number().int().min(1).max(10_000).optional(),
    linkedWalletId: objectId.optional(),
  })
  .strict();
export const swapDraftSchema = z
  .object({
    idempotencyKey,
    from: swapAsset,
    amount: swapAmount,
    slippageBps: z.number().int().min(1).max(10_000).optional(),
    linkedWalletId: objectId.optional(),
  })
  .strict();
export const swapApprovalSchema = z.object({ idempotencyKey, amount: swapAmount, linkedWalletId: objectId.optional() }).strict();

// Phase W-1: Beryl Names (name.beryl) actions.
const nameRecord = z.string().trim().max(200).optional();
export const nameActionSchema = z
  .object({
    action: z.enum(["register", "transfer_name", "update_records", "set_primary", "clear_primary", "release"]),
    name: z.string().trim().max(40),
    wallet: z.string().trim().min(1).max(64),
    newOwner: z.string().trim().max(64).optional(),
    records: z.object({ evm: nameRecord, sol: nameRecord, btc: nameRecord, avatar: nameRecord }).strict().optional(),
    idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).optional(),
  })
  .strict();

export const nameRefreshSchema = z.object({ name: z.string().trim().max(40) }).strict();
