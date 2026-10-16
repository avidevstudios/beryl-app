import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { BeryvaAccount } from "@/models/beryva/BeryvaAccount";
import { LinkedWallet, type ILinkedWallet } from "@/models/beryva/LinkedWallet";
import { WalletLinkNonce } from "@/models/beryva/WalletLinkNonce";
import { WalletAuditLog } from "@/models/beryva/WalletAuditLog";
import { rateLimiter } from "@/server/lib/rate-limit";
import { checksumAddress, parseWalletAddress, shortenAddress } from "@/lib/beryva/address";
import { SEPOLIA_CHAIN_ID, explorerAddressUrl } from "@/lib/beryva/chains";
import { listAssets, type BeryvaAssetKey } from "@/lib/beryva/assets";
import { formatAmount } from "@/lib/beryva/units";
import { BALANCE_CACHE_SECONDS, BERYVA_RATE_LIMITS, MAX_LINKED_WALLETS } from "@/lib/beryva/limits";
import { hasOpenedBeryva } from "@/server/beryva/account.service";
import { buildLinkMessage, checkLinkMessage, newNonce, verifyLinkSignature, type LinkMessageProblem } from "@/server/beryva/siwe";
import { ChainUnavailableError, chainReader } from "@/server/beryva/chain-reader";
import { sendWalletSecurityAlert } from "@/server/beryva/security-alert";
import type { BeryvaRequestContext } from "@/server/beryva/request-context";

/**
 * Phase I-3: outside wallets linked to a Beryl account.
 *
 * From Beryva (apps/api/src/routes/wallets.route.ts): a server-issued,
 * single-use, 10-minute nonce; the signature checked on the server; one
 * address per account. Changed: full Sign-In with Ethereum (siwe.ts),
 * EIP-1271 wallets, the nonce is consumed before the signature is checked
 * (so even a failed attempt can't be retried with it), the 5-wallet limit,
 * nicknames, a main wallet, the audit log and security alerts. EVM only
 * (no Solana).
 */

export interface LinkedWalletView {
  walletId: string;
  /** Checksummed. */
  address: string;
  shortAddress: string;
  nickname: string | null;
  isMain: boolean;
  signatureType: "eoa" | "contract";
  linkedAt: string;
  explorerUrl: string;
}

export type WalletFailure =
  | { ok: false; reason: "rate_limited"; resetAt: Date }
  | { ok: false; reason: "not_opened" | "invalid_address" | "limit_reached" | "not_found" | "invalid_nickname" }
  | { ok: false; reason: LinkMessageProblem | "nonce_unknown" | "nonce_used" | "message_mismatch" | "bad_signature" | "linked_elsewhere" }
  | { ok: false; reason: "chain_unavailable" };

function toId(id: string | Types.ObjectId) {
  return typeof id === "string" ? new Types.ObjectId(id) : id;
}

function toView(w: Pick<ILinkedWallet, "_id" | "address" | "nickname" | "isMain" | "signatureType" | "linkedAt">): LinkedWalletView {
  const address = checksumAddress(w.address);
  return {
    walletId: w._id.toString(),
    address,
    shortAddress: shortenAddress(address),
    nickname: w.nickname ?? null,
    isMain: w.isMain,
    signatureType: w.signatureType,
    linkedAt: w.linkedAt.toISOString(),
    explorerUrl: explorerAddressUrl(address),
  };
}

async function limited(key: keyof typeof BERYVA_RATE_LIMITS, userId: string): Promise<WalletFailure | null> {
  const { limit, windowSeconds } = BERYVA_RATE_LIMITS[key];
  const result = await rateLimiter.consume(`beryva-${key}:${userId}`, limit, windowSeconds);
  return result.allowed ? null : { ok: false, reason: "rate_limited", resetAt: result.resetAt };
}

function isDuplicateKey(err: unknown): err is { code: number; keyPattern?: Record<string, unknown> } {
  return Boolean(err && typeof err === "object" && (err as { code?: number }).code === 11000);
}

export async function listWallets(userId: string): Promise<LinkedWalletView[]> {
  await connectToDatabase();
  const rows = await LinkedWallet.find({ userId: toId(userId) })
    .sort({ linkedAt: 1 })
    .lean();
  // Main wallet first, then oldest first.
  return rows.sort((a, b) => Number(b.isMain) - Number(a.isMain)).map(toView);
}

/** Step 1: the message the wallet will sign. Built and remembered by the server. */
export async function requestLinkMessage(userId: string, rawAddress: string): Promise<{ ok: true; message: string; expiresAt: string } | WalletFailure> {
  const rate = await limited("nonce", userId);
  if (rate) return rate;
  if (!(await hasOpenedBeryva(userId))) return { ok: false, reason: "not_opened" };
  const parsed = parseWalletAddress(rawAddress);
  if (!parsed.ok) return { ok: false, reason: "invalid_address" };

  await connectToDatabase();
  const uid = toId(userId);
  const mine = await LinkedWallet.exists({ userId: uid, chainId: SEPOLIA_CHAIN_ID, address: parsed.address });
  if (!mine) {
    const account = await BeryvaAccount.findOne({ userId: uid }).select("walletCount").lean();
    if ((account?.walletCount ?? 0) >= MAX_LINKED_WALLETS) return { ok: false, reason: "limit_reached" };
  }

  const nonce = newNonce();
  const { message, expiresAt } = buildLinkMessage({ address: parsed.address, nonce, issuedAt: new Date() });
  await WalletLinkNonce.create({ nonce, userId: uid, address: parsed.address, chainId: SEPOLIA_CHAIN_ID, message, expiresAt });
  return { ok: true, message, expiresAt: expiresAt.toISOString() };
}

export type LinkResult = { ok: true; wallet: LinkedWalletView; alreadyLinked: boolean } | WalletFailure;

/** Step 2: the signed message comes back. Every check happens here, on the server. */
export async function linkWallet(userId: string, input: { message: string; signature: string; nickname?: string }, context: BeryvaRequestContext): Promise<LinkResult> {
  const rate = await limited("link", userId);
  if (rate) return rate;
  if (!(await hasOpenedBeryva(userId))) return { ok: false, reason: "not_opened" };

  const now = new Date();
  const checked = checkLinkMessage(input.message, now);
  if (!checked.ok) return { ok: false, reason: checked.reason };
  const { address, nonce } = checked.parsed;

  await connectToDatabase();
  const uid = toId(userId);
  // Single use: claimed in one atomic update, before anything else can use it.
  const claimed = await WalletLinkNonce.findOneAndUpdate({ nonce, userId: uid, usedAt: { $exists: false } }, { $set: { usedAt: now } }, { new: false }).lean();
  if (!claimed) {
    const known = await WalletLinkNonce.exists({ nonce, userId: uid });
    return { ok: false, reason: known ? "nonce_used" : "nonce_unknown" };
  }
  if (claimed.expiresAt.getTime() <= now.getTime()) return { ok: false, reason: "expired" };
  // Exactly the message the server issued, for that address: nothing in it was changed.
  if (claimed.message !== input.message || claimed.address !== address || claimed.chainId !== SEPOLIA_CHAIN_ID) {
    return { ok: false, reason: "message_mismatch" };
  }

  let signatureType: "eoa" | "contract" | null;
  try {
    signatureType = await verifyLinkSignature(address, input.message, input.signature);
  } catch (err) {
    if (err instanceof ChainUnavailableError) return { ok: false, reason: "chain_unavailable" };
    throw err;
  }
  if (!signatureType) return { ok: false, reason: "bad_signature" };

  // One address, one Beryl user. Only told after the signature proved ownership.
  const existing = await LinkedWallet.findOne({ chainId: SEPOLIA_CHAIN_ID, address }).lean();
  if (existing) {
    return existing.userId.equals(uid) ? { ok: true, wallet: toView(existing), alreadyLinked: true } : { ok: false, reason: "linked_elsewhere" };
  }

  // Take a slot atomically: two links at once can't both pass the limit.
  const slot = await BeryvaAccount.findOneAndUpdate({ userId: uid, walletCount: { $lt: MAX_LINKED_WALLETS } }, { $inc: { walletCount: 1 } });
  if (!slot) return { ok: false, reason: "limit_reached" };

  const nickname = input.nickname?.trim() || undefined;
  const create = async (isMain: boolean) => LinkedWallet.create({ userId: uid, chainId: SEPOLIA_CHAIN_ID, address, nickname, isMain, signatureType, linkedAt: now });
  let wallet;
  try {
    const hasMain = await LinkedWallet.exists({ userId: uid, isMain: true });
    try {
      wallet = await create(!hasMain);
    } catch (err) {
      // Another link made a main wallet at the same moment: this one isn't main.
      // (the one-main index is keyed on userId alone; the address index on chainId + address)
      if (isDuplicateKey(err) && err.keyPattern && "userId" in err.keyPattern) wallet = await create(false);
      else throw err;
    }
  } catch (err) {
    await BeryvaAccount.updateOne({ userId: uid }, { $inc: { walletCount: -1 } });
    if (isDuplicateKey(err)) {
      const raced = await LinkedWallet.findOne({ chainId: SEPOLIA_CHAIN_ID, address }).lean();
      if (raced?.userId.equals(uid)) return { ok: true, wallet: toView(raced), alreadyLinked: true };
      return { ok: false, reason: "linked_elsewhere" };
    }
    throw err;
  }

  await recordAndAlert(userId, "link", address, context, now);
  return { ok: true, wallet: toView(wallet), alreadyLinked: false };
}

async function recordAndAlert(userId: string, action: "link" | "unlink", address: string, context: BeryvaRequestContext, at: Date) {
  await WalletAuditLog.create({
    userId: toId(userId),
    action,
    chainId: SEPOLIA_CHAIN_ID,
    address,
    ...(context.sessionId && Types.ObjectId.isValid(context.sessionId) ? { sessionId: new Types.ObjectId(context.sessionId) } : {}),
    ...(context.device ? { device: context.device } : {}),
    ...(context.ip ? { ip: context.ip } : {}),
    at,
  });
  await sendWalletSecurityAlert({ userId, action, address, context, at });
}

export async function unlinkWallet(userId: string, walletId: string, context: BeryvaRequestContext): Promise<{ ok: true } | WalletFailure> {
  const rate = await limited("unlink", userId);
  if (rate) return rate;
  if (!Types.ObjectId.isValid(walletId)) return { ok: false, reason: "not_found" };
  await connectToDatabase();
  const uid = toId(userId);
  const removed = await LinkedWallet.findOneAndDelete({ _id: new Types.ObjectId(walletId), userId: uid }).lean();
  if (!removed) return { ok: false, reason: "not_found" };
  await BeryvaAccount.updateOne({ userId: uid, walletCount: { $gt: 0 } }, { $inc: { walletCount: -1 } });
  if (removed.isMain) {
    // The oldest remaining wallet becomes main.
    await LinkedWallet.findOneAndUpdate({ userId: uid }, { $set: { isMain: true } }, { sort: { linkedAt: 1 } }).catch(() => {});
  }
  await recordAndAlert(userId, "unlink", removed.address, context, new Date());
  return { ok: true };
}

export async function updateWallet(
  userId: string,
  walletId: string,
  patch: { nickname?: string | null; main?: true }
): Promise<{ ok: true; wallet: LinkedWalletView } | WalletFailure> {
  const rate = await limited("edit", userId);
  if (rate) return rate;
  if (!Types.ObjectId.isValid(walletId)) return { ok: false, reason: "not_found" };
  await connectToDatabase();
  const uid = toId(userId);
  const id = new Types.ObjectId(walletId);
  const wallet = await LinkedWallet.findOne({ _id: id, userId: uid }).lean();
  if (!wallet) return { ok: false, reason: "not_found" };

  if (patch.nickname !== undefined) {
    const nickname = patch.nickname?.trim() ?? "";
    await LinkedWallet.updateOne({ _id: id }, nickname ? { $set: { nickname } } : { $unset: { nickname: 1 } });
  }
  if (patch.main && !wallet.isMain) {
    for (let attempt = 0; attempt < 2; attempt++) {
      await LinkedWallet.updateMany({ userId: uid, isMain: true, _id: { $ne: id } }, { $set: { isMain: false } });
      try {
        await LinkedWallet.updateOne({ _id: id, userId: uid }, { $set: { isMain: true } });
        break;
      } catch (err) {
        if (!isDuplicateKey(err) || attempt === 1) throw err;
      }
    }
  }
  const updated = await LinkedWallet.findById(id).lean();
  return updated ? { ok: true, wallet: toView(updated) } : { ok: false, reason: "not_found" };
}

// ---- Balances ----

export interface WalletBalancesView {
  walletId: string;
  ok: boolean;
  /** Base units as decimal strings (JSON has no BigInt), plus a display string. */
  balances: { key: BeryvaAssetKey; symbol: string; name: string; amount: string; formatted: string }[];
  error: string | null;
}

type CachedBalances = { at: number; values: Record<BeryvaAssetKey, bigint> };
const balanceCache = new Map<string, CachedBalances>();
const BALANCE_CACHE_MAX = 1000;

/** Tests only. */
export function clearBalanceCacheForTests() {
  balanceCache.clear();
}

async function readBalances(address: string): Promise<Record<BeryvaAssetKey, bigint>> {
  const cached = balanceCache.get(address);
  if (cached && Date.now() - cached.at < BALANCE_CACHE_SECONDS * 1000) return cached.values;
  const reader = chainReader();
  const assets = listAssets(SEPOLIA_CHAIN_ID);
  const amounts = await Promise.all(assets.map((a) => (a.tokenAddress ? reader.tokenBalance(a.tokenAddress, address) : reader.nativeBalance(address))));
  const values = Object.fromEntries(assets.map((a, i) => [a.key, amounts[i]!])) as Record<BeryvaAssetKey, bigint>;
  if (balanceCache.size >= BALANCE_CACHE_MAX) balanceCache.delete(balanceCache.keys().next().value!);
  balanceCache.set(address, { at: Date.now(), values });
  return values;
}

export async function walletBalances(userId: string): Promise<{ ok: true; items: WalletBalancesView[]; checkedAt: string } | WalletFailure> {
  const rate = await limited("balances", userId);
  if (rate) return rate;
  if (!(await hasOpenedBeryva(userId))) return { ok: false, reason: "not_opened" };
  await connectToDatabase();
  const wallets = await LinkedWallet.find({ userId: toId(userId) })
    .select("_id address")
    .lean();
  const assets = listAssets(SEPOLIA_CHAIN_ID);
  const items = await Promise.all(
    wallets.map(async (w): Promise<WalletBalancesView> => {
      try {
        const values = await readBalances(w.address);
        return {
          walletId: w._id.toString(),
          ok: true,
          balances: assets.map((a) => ({
            key: a.key,
            symbol: a.symbol,
            name: a.name,
            amount: values[a.key].toString(),
            formatted: formatAmount(values[a.key], a.decimals),
          })),
          error: null,
        };
      } catch (err) {
        const message = err instanceof ChainUnavailableError ? err.message : "Couldn't load this wallet's balances. Try again in a minute.";
        return { walletId: w._id.toString(), ok: false, balances: [], error: message };
      }
    })
  );
  if (items.length > 0 && items.every((i) => !i.ok)) return { ok: false, reason: "chain_unavailable" };
  return { ok: true, items, checkedAt: new Date().toISOString() };
}
