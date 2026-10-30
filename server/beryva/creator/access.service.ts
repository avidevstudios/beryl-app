import { Types } from "mongoose";
import type { Hex } from "viem";
import { connectToDatabase } from "@/lib/mongodb";
import { PaidPost, type IPaidPost } from "@/models/beryva/creator/PaidPost";
import { CreatorAccessCache } from "@/models/beryva/creator/CreatorChainEvent";
import { creatorChain } from "@/server/beryva/creator/chain";
import { addressesOf, blockedEitherWay } from "@/server/beryva/creator/people";
import { creatorLimited, fail, oid, type CreatorFailure } from "@/server/beryva/creator/common";
import { decryptMedia } from "@/server/services/ipfs/content-crypto";
import { ipfsGatewayBase } from "@/server/services/ipfs/pinner";
import { accessPda } from "@/lib/beryva/creator/solana";
import { discriminator } from "@/lib/beryva/names/program";
import { ACCESS_CACHE_SECONDS, PAID_MEDIA_MAX_BYTES } from "@/lib/beryva/creator/config";

/**
 * Phase W-2: who may see a paid post's full media.
 *
 * - The creator, always.
 * - Anyone with an on-chain access record for one of their wallets (the
 *   Beryva wallet, sign-in wallets and, on Sepolia, linked wallets): Beryl
 *   Tips' Access account at ["access", post, buyer] on Solana, or
 *   BerylPaidPosts.hasAccess(key, buyer) on Sepolia. The answer is cached
 *   for ACCESS_CACHE_SECONDS.
 * - Never across a block.
 *
 * This is server-gated with on-chain proof, not trustless: the media is
 * encrypted on IPFS and only this server holds the key, so the server
 * decides; the chain is what it checks. docs/beryva.md says so plainly.
 */
async function onChainAccess(paid: IPaidPost, userId: Types.ObjectId): Promise<{ has: boolean; address: string | null }> {
  const wallets = await addressesOf(userId, paid.chain);
  const reader = creatorChain();
  for (const w of wallets) {
    if (paid.chain === "solana") {
      const data = await reader.sol.account(await accessPda(paid.onchainKey, w.address));
      if (data && data.length >= 8 && discriminator("account", "Access").every((b, i) => data[i] === b)) return { has: true, address: w.address };
    } else if (await reader.evm.hasAccess(paid.onchainKey as Hex, w.address)) {
      return { has: true, address: w.address };
    }
  }
  return { has: false, address: null };
}

export async function hasPaidAccess(paid: IPaidPost, userId: Types.ObjectId, opts: { fresh?: boolean } = {}): Promise<boolean> {
  if (paid.creatorUserId.equals(userId)) return true;
  if (await blockedEitherWay(paid.creatorUserId, userId)) return false;
  await connectToDatabase();
  if (!opts.fresh) {
    const cached = await CreatorAccessCache.findOne({ paidPostId: paid._id, userId, expiresAt: { $gt: new Date() } }).lean();
    if (cached) return cached.hasAccess;
  }
  const r = await onChainAccess(paid, userId);
  await CreatorAccessCache.updateOne(
    { paidPostId: paid._id, userId },
    { $set: { hasAccess: r.has, address: r.address, expiresAt: new Date(Date.now() + ACCESS_CACHE_SECONDS * 1000) } },
    { upsert: true }
  );
  return r.has;
}

/** Ciphertext fetched from IPFS, kept in memory for a while (bounded) so a video can be seeked without refetching. */
const CACHE_LIMIT_BYTES = 64 * 1024 * 1024;
const cache = new Map<string, Buffer>();
let cachedBytes = 0;

function remember(cid: string, bytes: Buffer) {
  if (bytes.length > CACHE_LIMIT_BYTES / 2) return;
  while (cachedBytes + bytes.length > CACHE_LIMIT_BYTES && cache.size > 0) {
    const [oldest, b] = cache.entries().next().value as [string, Buffer];
    cache.delete(oldest);
    cachedBytes -= b.length;
  }
  cache.set(cid, bytes);
  cachedBytes += bytes.length;
}

let fetchOverride: ((cid: string) => Promise<Buffer>) | null = null;

export function setIpfsFetchForTests(fn: ((cid: string) => Promise<Buffer>) | null) {
  fetchOverride = fn;
  cache.clear();
  cachedBytes = 0;
}

async function ciphertextOf(cid: string): Promise<Buffer> {
  const hit = cache.get(cid);
  if (hit) return hit;
  if (fetchOverride) return fetchOverride(cid);
  const gateways = Array.from(new Set([ipfsGatewayBase(), "https://gateway.pinata.cloud", "https://ipfs.io", "https://dweb.link"]));
  for (const g of gateways) {
    try {
      const res = await fetch(`${g}/ipfs/${cid}`, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > PAID_MEDIA_MAX_BYTES + 64) continue;
      remember(cid, buf);
      return buf;
    } catch {
      // Next gateway.
    }
  }
  throw new Error("No IPFS gateway answered.");
}

export type PaidMedia = { ok: true; bytes: Buffer; mime: string } | CreatorFailure;

/** One decrypted file of a paid post, for someone allowed to see it. */
export async function paidMediaFor(userId: string, paidPostId: string, index: number): Promise<PaidMedia> {
  const limited = await creatorLimited("media", userId);
  if (limited) return limited;
  if (!Types.ObjectId.isValid(paidPostId) || !Number.isInteger(index) || index < 0) return fail("not_found", "Not found.");
  await connectToDatabase();
  const paid = await PaidPost.findById(oid(paidPostId));
  const m = paid?.media[index];
  if (!paid || !m) return fail("not_found", "Not found.");
  let allowed: boolean;
  try {
    allowed = await hasPaidAccess(paid, oid(userId));
  } catch {
    return fail("unavailable", "Couldn't check your access on the network. Try again in a minute.");
  }
  // The same answer as "doesn't exist", so locked media can't be probed.
  if (!allowed) return fail("not_found", "Not found.");
  let sealed: Buffer;
  try {
    sealed = await ciphertextOf(m.cid);
  } catch {
    return fail("unavailable", "Couldn't load this from IPFS. Try again in a minute.");
  }
  return { ok: true, bytes: decryptMedia(sealed, m, paid._id.toString(), index), mime: m.mime };
}
