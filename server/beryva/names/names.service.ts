import { Types } from "mongoose";
import { address, isAddress, type Address } from "@solana/kit";
import { connectToDatabase } from "@/lib/mongodb";
import { NameCache } from "@/models/beryva/NameCache";
import { BeryvaWallet } from "@/models/beryva/BeryvaWallet";
import { SignInWallet } from "@/models/SignInWallet";
import { rateLimiter } from "@/server/lib/rate-limit";
import { namesChain } from "@/server/beryva/names/chain";
import { ChainUnavailableError } from "@/server/beryva/chain-reader";
import { decodeNameRecord, decodePrimary, namePda, primaryPda, type NameRecordAccount } from "@/lib/beryva/names/program";
import { fullName, nameForRegistration, NAME_PROBLEM_TEXT, type NameProblem } from "@/lib/beryva/names/rules";
import { MIN_SOL_FOR_NAME_LAMPORTS, NAME_CACHE_SECONDS } from "@/lib/beryva/names/config";
import { checksumAddress } from "@/lib/beryva/address";

/**
 * Phase W-1: Beryl names in the app, read from Solana devnet on the server.
 *
 * - Lookups (free, taken or reserved) and records are cached for
 *   NAME_CACHE_SECONDS; the send flow reads fresh right before its review.
 * - A person's names: every name owned by one of their Solana wallets (the
 *   in-app Beryva wallet, and wallets they sign in with).
 * - The verified badge: their primary name, read on chain, whose record is
 *   still owned by that same wallet (a primary left behind after a
 *   transfer doesn't count).
 *
 * Writing (claiming, records, transfer, release) happens in the person's
 * own wallet: the server never holds a key that can change a name.
 */
export const NAME_RATE_LIMITS = {
  lookup: { limit: 60, windowSeconds: 60 },
  mine: { limit: 30, windowSeconds: 60 },
  /** Building a claim, records, primary, transfer or release. */
  action: { limit: 30, windowSeconds: 10 * 60 },
} as const;

export type NameLookup =
  | { status: "invalid"; name: string; problem: Exclude<NameProblem, "reserved">; message: string }
  | { status: "reserved"; name: string; message: string }
  | { status: "free"; name: string }
  | { status: "taken"; name: string; record: NameRecordAccount };

export class NamesUnavailableError extends ChainUnavailableError {
  constructor() {
    super();
    this.message = "Couldn't reach Solana devnet to look up names. Try again in a minute.";
  }
}

async function fromChain<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ChainUnavailableError) throw new NamesUnavailableError();
    throw err;
  }
}

async function cached<T>(key: string, fresh: boolean, load: () => Promise<T | null>): Promise<T | null> {
  await connectToDatabase();
  const now = new Date();
  if (!fresh) {
    const hit = await NameCache.findOne({ key, expiresAt: { $gt: now } }).lean();
    if (hit) return (hit.value as T | null) ?? null;
  }
  const value = await load();
  await NameCache.updateOne({ key }, { $set: { value: value as Record<string, unknown> | null, fetchedAt: now, expiresAt: new Date(now.getTime() + NAME_CACHE_SECONDS * 1000) } }, { upsert: true });
  return value;
}

/** The record of a canonical name from the chain (or the cache), or null when it's free. */
export async function readName(name: string, opts: { fresh?: boolean } = {}): Promise<NameRecordAccount | null> {
  return cached(`name:${name}`, Boolean(opts.fresh), () =>
    fromChain(async () => {
      const data = await namesChain().account(await namePda(name));
      if (!data || data.length === 0) return null;
      const record = decodeNameRecord(data);
      // The account at a name's PDA can only hold that name; anything else is ignored.
      return record.name === name ? record : null;
    })
  );
}

/** Forget what's cached about a name (after the person changed it in their wallet). */
export async function forgetName(name: string): Promise<void> {
  await connectToDatabase();
  await NameCache.deleteOne({ key: `name:${name}` });
}

export async function lookupName(input: string, opts: { fresh?: boolean } = {}): Promise<NameLookup> {
  const { name, problem } = nameForRegistration(input);
  if (problem === "reserved") return { status: "reserved", name, message: NAME_PROBLEM_TEXT.reserved };
  if (problem) return { status: "invalid", name, problem, message: NAME_PROBLEM_TEXT[problem] };
  const record = await readName(name, opts);
  return record ? { status: "taken", name, record } : { status: "free", name };
}

export async function nameLimited(kind: keyof typeof NAME_RATE_LIMITS, subject: string): Promise<Date | null> {
  const { limit, windowSeconds } = NAME_RATE_LIMITS[kind];
  const r = await rateLimiter.consume(`names-${kind}:${subject}`, limit, windowSeconds);
  return r.allowed ? null : r.resetAt;
}

// ---------------------------------------------------------------------------
// A person's wallets and names

/** The Solana wallets that are this person's: the in-app Beryva wallet and their Solana sign-in wallets. */
export async function solanaWalletsOf(userId: string | Types.ObjectId): Promise<{ address: string; source: "beryva" | "signin" }[]> {
  await connectToDatabase();
  const uid = typeof userId === "string" ? new Types.ObjectId(userId) : userId;
  const [wallet, signins] = await Promise.all([BeryvaWallet.findOne({ userId: uid }).select("addresses.sol").lean(), SignInWallet.find({ userId: uid, chain: "solana" }).select("address").lean()]);
  const out: { address: string; source: "beryva" | "signin" }[] = [];
  if (wallet?.addresses?.sol) out.push({ address: wallet.addresses.sol, source: "beryva" });
  for (const s of signins) if (!out.some((o) => o.address === s.address)) out.push({ address: s.address, source: "signin" });
  return out;
}

export interface MyNamesView {
  wallets: { address: string; source: "beryva" | "signin"; primary: string | null; lamports: string | null; needsFaucet: boolean }[];
  names: (NameRecordAccount & { primaryOf: string | null })[];
}

export async function myNames(userId: string): Promise<MyNamesView> {
  const wallets = await solanaWalletsOf(userId);
  const chain = namesChain();
  const out: MyNamesView = { wallets: [], names: [] };
  await fromChain(async () => {
    for (const w of wallets) {
      const owner = address(w.address);
      // The PDA first, so the reads are handled together if devnet is down.
      const primaryAddress = await primaryPda(owner);
      const [rows, primaryData, lamports] = await Promise.all([chain.namesOwnedBy(owner), chain.account(primaryAddress), chain.balance(owner).catch(() => null)]);
      let primary: string | null = null;
      if (primaryData && primaryData.length > 0) {
        const p = decodePrimary(primaryData);
        // Only if this wallet still owns that name.
        if (rows.some((r) => decodeNameRecord(r.data).name === p.name)) primary = p.name;
      }
      out.wallets.push({ address: w.address, source: w.source, primary, lamports: lamports === null ? null : lamports.toString(), needsFaucet: lamports !== null && lamports < MIN_SOL_FOR_NAME_LAMPORTS });
      for (const r of rows) {
        const rec = decodeNameRecord(r.data);
        out.names.push({ ...rec, primaryOf: primary === rec.name ? w.address : null });
      }
    }
  });
  out.names.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

// ---------------------------------------------------------------------------
// The verified badge

export interface VerifiedName {
  name: string;
  wallet: string;
}

/**
 * The person's verified name.beryl: the primary name of one of their own
 * Solana wallets, whose record that wallet still owns. Cached; a chain
 * that doesn't answer means no badge rather than an error.
 */
export async function verifiedNameOf(userId: string | Types.ObjectId): Promise<VerifiedName | null> {
  const uid = userId.toString();
  try {
    return await cached<VerifiedName>(`badge:${uid}`, false, async () => {
      const chain = namesChain();
      for (const w of await solanaWalletsOf(uid)) {
        const data = await chain.account(await primaryPda(address(w.address)));
        if (!data || data.length === 0) continue;
        const p = decodePrimary(data);
        if (p.wallet !== w.address) continue;
        const record = await readName(p.name);
        if (record?.owner === w.address) return { name: p.name, wallet: w.address };
      }
      return null;
    });
  } catch (err) {
    if (err instanceof ChainUnavailableError) return null;
    throw err;
  }
}

export async function forgetBadge(userId: string): Promise<void> {
  await connectToDatabase();
  await NameCache.deleteOne({ key: `badge:${userId}` });
}

// ---------------------------------------------------------------------------
// name.beryl as a send recipient

export type NameAsset = "ETH" | "USDC" | "SOL" | "BTC";

export type ResolvedRecipient =
  | { ok: true; name: string; address: string; owner: string; from: "record" | "owner" }
  | { ok: false; reason: "not_found" | "no_address" | "unavailable"; message: string };

/**
 * The address a name pays to on the asset's network, read fresh from the
 * chain: ETH and USDC its Ethereum record, BTC its Bitcoin record, SOL its
 * Solana record or else the owner wallet itself (a Solana address).
 */
export async function resolveNameForAsset(name: string, asset: NameAsset): Promise<ResolvedRecipient> {
  let record: NameRecordAccount | null;
  try {
    record = await readName(name, { fresh: true });
  } catch (err) {
    if (err instanceof NamesUnavailableError) return { ok: false, reason: "unavailable", message: err.message };
    throw err;
  }
  if (!record) return { ok: false, reason: "not_found", message: `${fullName(name)} isn't registered. Check the spelling.` };
  const r = record.records;
  if (asset === "SOL") {
    const sol = r.sol && isAddress(r.sol) ? r.sol : record.owner;
    return { ok: true, name, address: sol, owner: record.owner, from: r.sol ? "record" : "owner" };
  }
  if (asset === "BTC") {
    if (!r.btc) return { ok: false, reason: "no_address", message: `${fullName(name)} has no Bitcoin address set. Ask them to add one, or use their address.` };
    return { ok: true, name, address: r.btc, owner: record.owner, from: "record" };
  }
  if (!r.evm) return { ok: false, reason: "no_address", message: `${fullName(name)} has no Ethereum address set. Ask them to add one, or use their address.` };
  return { ok: true, name, address: checksumAddress(r.evm), owner: record.owner, from: "record" };
}

export function isSolanaAddress(a: string): a is Address {
  return isAddress(a);
}
