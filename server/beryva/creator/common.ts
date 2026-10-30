import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { rateLimiter } from "@/server/lib/rate-limit";
import { WalletAuditLog, type WalletAuditAction } from "@/models/beryva/WalletAuditLog";
import type { BeryvaRequestContext } from "@/server/beryva/request-context";
import { ChainUnavailableError } from "@/server/beryva/chain-reader";
import { creatorChain } from "@/server/beryva/creator/chain";
import { decodeTipsConfig, tipsConfigPda, usdcAta } from "@/lib/beryva/creator/solana";
import { CREATOR_RATE_LIMITS, type CreatorChain } from "@/lib/beryva/creator/config";
import { formatUnitsDown } from "@/lib/beryva/creator/amounts";
import type { CreatorAsset } from "@/lib/beryva/creator/config";

/** Phase W-2: shared pieces of the creator services. */
export type CreatorFailureReason =
  | "rate_limited"
  | "bad_input"
  | "not_found"
  | "blocked"
  | "creator_unavailable"
  | "self"
  | "paused"
  | "frozen"
  | "not_opened"
  | "no_wallet"
  | "locked"
  | "not_your_wallet"
  | "creator_no_wallet"
  | "not_for_sale"
  | "already_bought"
  | "insufficient"
  | "needs_gas"
  | "not_registered"
  | "not_draft"
  | "bad_hash"
  | "hash_used"
  | "not_creator"
  | "already_paid"
  | "no_media"
  | "ipfs_unavailable"
  | "unavailable";

export type CreatorFailure = { ok: false; reason: CreatorFailureReason; message: string; resetAt?: Date; faucetUrl?: string };

export const fail = (reason: CreatorFailureReason, message: string, extra: Partial<CreatorFailure> = {}): CreatorFailure => ({ ok: false, reason, message, ...extra });

export const UNAVAILABLE_MESSAGE = "Couldn't reach the network. Try again in a minute.";

export const oid = (id: string | Types.ObjectId) => (typeof id === "string" ? new Types.ObjectId(id) : id);

export async function creatorLimited(kind: keyof typeof CREATOR_RATE_LIMITS, subject: string): Promise<CreatorFailure | null> {
  const { limit, windowMs } = CREATOR_RATE_LIMITS[kind];
  const r = await rateLimiter.consume(`creator-${kind}:${subject}`, limit, Math.round(windowMs / 1000));
  return r.allowed ? null : fail("rate_limited", "Too many tries. Wait a few minutes and try again.", { resetAt: r.resetAt });
}

/** Runs a chain read, turning "the network didn't answer" into a failure the screens can show. */
export async function fromChain<T>(fn: () => Promise<T>): Promise<T | CreatorFailure> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ChainUnavailableError) return fail("unavailable", UNAVAILABLE_MESSAGE);
    throw err;
  }
}

export const isFailure = (x: unknown): x is CreatorFailure => typeof x === "object" && x !== null && (x as { ok?: unknown }).ok === false;

export function amountText(amount: bigint | string, asset: CreatorAsset): string {
  return `${formatUnitsDown(BigInt(amount), asset)} ${asset}`;
}

/** Each chain's fee settings, read from the program or contract. */
export interface ChainFees {
  feeBps: number;
  /** Solana: the treasury wallet (an account of every tip and purchase). */
  treasury: string | null;
  /** Solana: whether the treasury's USDC account exists (needed only while the fee is above 0). */
  treasuryTokenReady: boolean;
}

export async function chainFees(chain: CreatorChain, contract: "tips" | "paidPosts"): Promise<ChainFees> {
  const reader = creatorChain();
  if (chain === "sepolia") return { feeBps: await reader.evm.feeBps(contract), treasury: null, treasuryTokenReady: true };
  const data = await reader.sol.account(await tipsConfigPda());
  if (!data) throw new NotInitializedError();
  const config = decodeTipsConfig(data);
  const treasuryTokenReady = config.feeBps === 0 ? true : (await reader.sol.tokenAmount(await usdcAta(config.treasury))) !== null;
  return { feeBps: config.feeBps, treasury: config.treasury, treasuryTokenReady };
}

export class NotInitializedError extends Error {
  constructor() {
    super("Beryl Tips isn't set up on devnet yet.");
  }
}

/** Phase W-2: the wallet audit log entry of a tip, purchase or paid-post step. Never throws. */
export async function auditCreator(p: {
  userId: Types.ObjectId;
  action: WalletAuditAction;
  context?: BeryvaRequestContext | null;
  asset?: string;
  amount?: string;
  toAddress?: string;
  hash?: string | null;
  sendId?: Types.ObjectId | null;
  detail: string;
}): Promise<void> {
  try {
    await connectToDatabase();
    await WalletAuditLog.create({
      userId: p.userId,
      action: p.action,
      asset: p.asset,
      amount: p.amount,
      toAddress: p.toAddress,
      hash: p.hash ?? undefined,
      sendId: p.sendId ?? undefined,
      detail: p.detail.slice(0, 120),
      sessionId: p.context?.sessionId && Types.ObjectId.isValid(p.context.sessionId) ? new Types.ObjectId(p.context.sessionId) : undefined,
      device: p.context?.device,
      ip: p.context?.ip,
      at: new Date(),
    });
  } catch (err) {
    console.error("[creator] audit log write failed", err);
  }
}
