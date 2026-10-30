import { Types } from "mongoose";
import { ed25519 } from "@noble/curves/ed25519";
import { getAddressEncoder, isAddress, type Address } from "@solana/kit";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { SignInWallet, WalletAuthNonce, type ISignInWallet, type SignInChain } from "@/models/SignInWallet";
import { WalletAuditLog } from "@/models/beryva/WalletAuditLog";
import { rateLimiter } from "@/server/lib/rate-limit";
import { siweSite } from "@/server/beryva/config";
import { createSiweMessage, generateSiweNonce } from "viem/siwe";
import { checkLinkMessage, verifyLinkSignature } from "@/server/beryva/siwe";
import { ChainUnavailableError } from "@/server/beryva/chain-reader";
import { checksumAddress, isValidEvmAddress, normalizeEvmAddress } from "@/lib/beryva/address";
import { SEPOLIA_CHAIN_ID } from "@/lib/beryva/chains";
import { createSiwsMessage, parseSiwsMessage, SIWS_CHAIN_ID } from "@/lib/wallet-auth/siws";
import { signInRefusal } from "@/server/services/account-restriction.service";
import type { BeryvaRequestContext } from "@/server/beryva/request-context";
import { BRAND } from "@/lib/brand";

/**
 * Phase W-1: signing in to Beryl with a wallet, no email needed.
 *
 * - Ethereum: Sign-In with Ethereum (EIP-4361), checked with the I-3 code
 *   (server/beryva/siwe.ts): domain, URI, chain (Sepolia), version, time,
 *   and plain or smart-contract wallets (EIP-1271, ERC-6492).
 * - Solana: Sign-In with Solana (lib/wallet-auth/siws.ts), an ed25519
 *   signature over the exact text, checked here.
 * - Nonces (models/SignInWallet.ts): issued by the server, 10 minutes,
 *   used once in the same atomic update that accepts them, bound to one
 *   purpose ("signin" or "link"), one chain and one address. The signed
 *   text must equal the text the server built for that nonce.
 *
 * A wallet nobody uses yet starts a new account: the caller gets a
 * short-lived pending-signup token and the person goes through the normal
 * profile setup. Restricted accounts are refused like at email sign-in.
 * Every wallet sign-in, link and removal is in the audit log.
 */
export const WALLET_NONCE_TTL_MINUTES = 10;
export const MAX_SIGNIN_WALLETS = 5;
const CLOCK_SKEW_MS = 60_000;

export const SIGNIN_STATEMENT = `Sign in to ${BRAND.name} with this wallet. This doesn't send a transaction or cost anything.`;
export const LINK_SIGNIN_STATEMENT = `Let this wallet sign in to my ${BRAND.name} account. This doesn't send a transaction or cost anything.`;

export const WALLET_AUTH_RATE_LIMITS = {
  /** Per IP: asking for a message to sign. */
  nonceIp: { limit: 30, windowSeconds: 10 * 60 },
  /** Per address: asking and signing in. */
  address: { limit: 10, windowSeconds: 10 * 60 },
  /** Per signed-in account: adding or removing sign-in wallets. */
  manage: { limit: 20, windowSeconds: 60 * 60 },
} as const;

export type WalletAuthReason =
  | "rate_limited"
  | "invalid_address"
  | "malformed"
  | "wrong_domain"
  | "wrong_uri"
  | "wrong_chain"
  | "expired"
  | "not_yet_valid"
  | "nonce_unknown"
  | "nonce_used"
  | "message_mismatch"
  | "bad_signature"
  | "chain_unavailable"
  | "restricted"
  | "linked_elsewhere"
  | "limit_reached"
  | "not_found"
  | "last_sign_in_method";

export type WalletAuthFailure = { ok: false; reason: WalletAuthReason; message: string; resetAt?: Date };

const MESSAGES: Record<WalletAuthReason, string> = {
  rate_limited: "Too many tries. Wait a few minutes and try again.",
  invalid_address: "That isn't a valid wallet address.",
  malformed: "That sign-in message isn't valid. Start again.",
  wrong_domain: `That message was made for a different site. Start again from ${BRAND.name}.`,
  wrong_uri: `That message was made for a different site. Start again from ${BRAND.name}.`,
  wrong_chain: `That message is for a different network. Start again from ${BRAND.name}.`,
  expired: "That sign-in message expired. Start again.",
  not_yet_valid: "That message isn't valid yet. Check your device's clock and start again.",
  nonce_unknown: `That message wasn't issued by ${BRAND.name}. Start again.`,
  nonce_used: "That message was already used. Start again.",
  message_mismatch: `The signed message doesn't match the one ${BRAND.name} sent. Start again.`,
  bad_signature: "That signature doesn't match this wallet. Sign with the wallet you chose.",
  chain_unavailable: "Couldn't reach the network to check this wallet. Try again in a minute.",
  restricted: "This account can't sign in right now.",
  linked_elsewhere: "This wallet already signs in to another account.",
  limit_reached: `You can have up to ${MAX_SIGNIN_WALLETS} sign-in wallets. Remove one to add another.`,
  not_found: "That wallet isn't one of your sign-in wallets.",
  last_sign_in_method: "That's your only way to sign in. Add an email or another wallet first.",
};

function fail(reason: WalletAuthReason, extra: Partial<WalletAuthFailure> = {}): WalletAuthFailure {
  return { ok: false, reason, message: MESSAGES[reason], ...extra };
}

async function limited(key: keyof typeof WALLET_AUTH_RATE_LIMITS, subject: string): Promise<WalletAuthFailure | null> {
  const { limit, windowSeconds } = WALLET_AUTH_RATE_LIMITS[key];
  const r = await rateLimiter.consume(`wallet-auth-${key}:${subject}`, limit, windowSeconds);
  return r.allowed ? null : fail("rate_limited", { resetAt: r.resetAt });
}

/** The address as stored: Ethereum lowercased, Solana as is. Null when it isn't valid for the chain. */
export function normalizeSignInAddress(chain: SignInChain, raw: string): string | null {
  const a = raw.trim();
  if (chain === "ethereum") return isValidEvmAddress(a) ? normalizeEvmAddress(a) : null;
  return isAddress(a) ? a : null;
}

// ---------------------------------------------------------------------------
// The message to sign

export async function walletMessage(
  input: { chain: SignInChain; address: string; purpose: "signin" | "link"; userId?: string | null },
  ip: string
): Promise<{ ok: true; message: string; expiresAt: string } | WalletAuthFailure> {
  const address = normalizeSignInAddress(input.chain, input.address);
  if (!address) return fail("invalid_address");
  const denied = (await limited("nonceIp", ip)) ?? (await limited("address", `${input.chain}:${address}`));
  if (denied) return denied;
  await connectToDatabase();
  const site = siweSite();
  const issuedAt = new Date();
  const expiresAt = new Date(issuedAt.getTime() + WALLET_NONCE_TTL_MINUTES * 60_000);
  const nonce = generateSiweNonce();
  const statement = input.purpose === "signin" ? SIGNIN_STATEMENT : LINK_SIGNIN_STATEMENT;
  const message =
    input.chain === "ethereum"
      ? createSiweMessage({ scheme: site.scheme, domain: site.domain, address: checksumAddress(address), statement, uri: site.origin, version: "1", chainId: SEPOLIA_CHAIN_ID, nonce, issuedAt, expirationTime: expiresAt })
      : createSiwsMessage({ domain: site.domain, address, statement, uri: site.origin, nonce, issuedAt, expirationTime: expiresAt });
  await WalletAuthNonce.create({ nonce, purpose: input.purpose, chain: input.chain, address, userId: input.userId ? new Types.ObjectId(input.userId) : null, message, expiresAt });
  return { ok: true, message, expiresAt: expiresAt.toISOString() };
}

// ---------------------------------------------------------------------------
// Checking a signed message

type Checked = { ok: true; chain: SignInChain; address: string; kind: "eoa" | "contract"; nonceUserId: Types.ObjectId | null };

/** Solana: the message's own fields, without the database. */
function checkSiws(message: string, now: Date): { ok: true; address: string; nonce: string } | WalletAuthFailure {
  const f = parseSiwsMessage(message);
  if (!f) return fail("malformed");
  const site = siweSite();
  if (f.domain !== site.domain) return fail("wrong_domain");
  if (f.uri !== site.origin) return fail("wrong_uri");
  if (f.chainId !== SIWS_CHAIN_ID) return fail("wrong_chain");
  if (f.expirationTime.getTime() <= now.getTime()) return fail("expired");
  if (f.issuedAt.getTime() > now.getTime() + CLOCK_SKEW_MS) return fail("not_yet_valid");
  if (!isAddress(f.address)) return fail("malformed");
  return { ok: true, address: f.address, nonce: f.nonce };
}

export function verifySiwsSignature(address: string, message: string, signatureBase64: string): boolean {
  try {
    const sig = Buffer.from(signatureBase64, "base64");
    if (sig.length !== 64) return false;
    const pub = getAddressEncoder().encode(address as Address) as unknown as Uint8Array;
    return ed25519.verify(new Uint8Array(sig), new TextEncoder().encode(message), pub);
  } catch {
    return false;
  }
}

/**
 * The shared checks for a signed message: its fields, its nonce (issued for
 * this purpose, chain and address, unused, unexpired, the same text), and
 * the signature. The nonce is used up only once the signature is good.
 */
async function checkSigned(input: { chain: SignInChain; message: string; signature: string; purpose: "signin" | "link"; userId?: string }): Promise<Checked | WalletAuthFailure> {
  if (typeof input.message !== "string" || typeof input.signature !== "string" || input.message.length > 2000 || input.signature.length > 4096) return fail("malformed");
  const now = new Date();
  let address: string;
  let nonce: string;
  if (input.chain === "ethereum") {
    const c = checkLinkMessage(input.message, now);
    if (!c.ok) return fail(c.reason);
    address = c.parsed.address;
    nonce = c.parsed.nonce;
  } else {
    const c = checkSiws(input.message, now);
    if (!c.ok) return c;
    address = c.address;
    nonce = c.nonce;
  }
  const denied = await limited("address", `${input.chain}:${address}`);
  if (denied) return denied;

  await connectToDatabase();
  const row = await WalletAuthNonce.findOne({ nonce });
  if (!row || row.purpose !== input.purpose || row.chain !== input.chain || row.address !== address) return fail("nonce_unknown");
  if (input.purpose === "link" && (!row.userId || row.userId.toString() !== input.userId)) return fail("nonce_unknown");
  if (row.usedAt) return fail("nonce_used");
  if (row.expiresAt <= now) return fail("expired");
  if (row.message !== input.message) return fail("message_mismatch");

  let kind: "eoa" | "contract" | null;
  if (input.chain === "ethereum") {
    try {
      kind = await verifyLinkSignature(address, input.message, input.signature);
    } catch (err) {
      if (err instanceof ChainUnavailableError) return fail("chain_unavailable");
      throw err;
    }
  } else {
    kind = verifySiwsSignature(address, input.message, input.signature) ? "eoa" : null;
  }
  if (!kind) return fail("bad_signature");

  // Used once: only one request can flip usedAt.
  const claimed = await WalletAuthNonce.updateOne({ _id: row._id, usedAt: null, expiresAt: { $gt: now } }, { $set: { usedAt: now } });
  if (claimed.modifiedCount !== 1) return fail("nonce_used");
  return { ok: true, chain: input.chain, address, kind, nonceUserId: row.userId ?? null };
}

async function auditWallet(userId: Types.ObjectId, action: "signin_wallet" | "signin_wallet_linked" | "signin_wallet_removed" | "account_created_by_wallet", w: { chain: SignInChain; address: string }, context: BeryvaRequestContext) {
  await WalletAuditLog.create({
    userId,
    action,
    chainId: w.chain === "ethereum" ? SEPOLIA_CHAIN_ID : undefined,
    address: w.chain === "ethereum" ? w.address : undefined,
    detail: `${w.chain}${w.chain === "solana" ? ` ${w.address}` : ""}`.slice(0, 120),
    sessionId: context.sessionId && Types.ObjectId.isValid(context.sessionId) ? new Types.ObjectId(context.sessionId) : undefined,
    device: context.device,
    ip: context.ip,
    at: new Date(),
  });
}

// ---------------------------------------------------------------------------
// Signing in

export type SignInResult =
  | { ok: true; existing: true; userId: Types.ObjectId }
  | { ok: true; existing: false; wallet: { chain: SignInChain; address: string; kind: "eoa" | "contract" } }
  | WalletAuthFailure;

/**
 * A signed sign-in message. A wallet that already signs in to an account
 * signs into it (the caller issues the session); a new one is handed back
 * so the caller can start the profile setup.
 */
export async function verifyWalletSignIn(input: { chain: SignInChain; message: string; signature: string }, context: BeryvaRequestContext): Promise<SignInResult> {
  const checked = await checkSigned({ ...input, purpose: "signin" });
  if (!checked.ok) return checked;
  const row = await SignInWallet.findOne({ chain: checked.chain, address: checked.address });
  if (!row) return { ok: true, existing: false, wallet: { chain: checked.chain, address: checked.address, kind: checked.kind } };
  const user = await User.findById(row.userId).select("restriction").lean();
  if (!user) return fail("nonce_unknown");
  const refused = signInRefusal(user);
  if (refused) return { ok: false, reason: "restricted", message: refused };
  await SignInWallet.updateOne({ _id: row._id }, { $set: { lastUsedAt: new Date() } });
  await auditWallet(row.userId, "signin_wallet", checked, context);
  return { ok: true, existing: true, userId: row.userId };
}

/** The new account's sign-in wallet, right after its profile was created. A wallet taken meanwhile fails. */
export async function attachFirstWallet(userId: Types.ObjectId, wallet: { chain: SignInChain; address: string; kind?: "eoa" | "contract" }, context: BeryvaRequestContext): Promise<boolean> {
  await connectToDatabase();
  try {
    await SignInWallet.create({ userId, chain: wallet.chain, address: wallet.address, kind: wallet.kind ?? "eoa", addedAt: new Date(), lastUsedAt: new Date() });
  } catch (err) {
    if ((err as { code?: number }).code === 11000) return false;
    throw err;
  }
  await auditWallet(userId, "account_created_by_wallet", wallet, context);
  return true;
}

// ---------------------------------------------------------------------------
// Managing sign-in wallets (Settings)

export interface SignInWalletView {
  walletId: string;
  chain: SignInChain;
  address: string;
  addedAt: string;
  lastUsedAt: string | null;
}

const view = (w: ISignInWallet): SignInWalletView => ({
  walletId: w._id.toString(),
  chain: w.chain,
  address: w.chain === "ethereum" ? checksumAddress(w.address) : w.address,
  addedAt: w.addedAt.toISOString(),
  lastUsedAt: w.lastUsedAt?.toISOString() ?? null,
});

export async function listSignInWallets(userId: string): Promise<SignInWalletView[]> {
  await connectToDatabase();
  const rows = await SignInWallet.find({ userId: new Types.ObjectId(userId) }).sort({ addedAt: 1 });
  return rows.map(view);
}

export async function linkSignInWallet(
  userId: string,
  input: { chain: SignInChain; message: string; signature: string },
  context: BeryvaRequestContext
): Promise<{ ok: true; wallet: SignInWalletView } | WalletAuthFailure> {
  const denied = await limited("manage", userId);
  if (denied) return denied;
  const checked = await checkSigned({ ...input, purpose: "link", userId });
  if (!checked.ok) return checked;
  const uid = new Types.ObjectId(userId);
  const existing = await SignInWallet.findOne({ chain: checked.chain, address: checked.address });
  if (existing) return existing.userId.equals(uid) ? { ok: true, wallet: view(existing) } : fail("linked_elsewhere");
  if ((await SignInWallet.countDocuments({ userId: uid })) >= MAX_SIGNIN_WALLETS) return fail("limit_reached");
  let row: ISignInWallet;
  try {
    row = await SignInWallet.create({ userId: uid, chain: checked.chain, address: checked.address, kind: checked.kind, addedAt: new Date() });
  } catch (err) {
    if ((err as { code?: number }).code === 11000) return fail("linked_elsewhere");
    throw err;
  }
  await auditWallet(uid, "signin_wallet_linked", checked, context);
  return { ok: true, wallet: view(row) };
}

/** Removes a sign-in wallet, unless it's the account's only way in. */
export async function removeSignInWallet(userId: string, walletId: string, context: BeryvaRequestContext): Promise<{ ok: true } | WalletAuthFailure> {
  const denied = await limited("manage", userId);
  if (denied) return denied;
  if (!Types.ObjectId.isValid(walletId)) return fail("not_found");
  await connectToDatabase();
  const uid = new Types.ObjectId(userId);
  const row = await SignInWallet.findOne({ _id: new Types.ObjectId(walletId), userId: uid });
  if (!row) return fail("not_found");
  const [user, count] = await Promise.all([User.findById(uid).select("email").lean(), SignInWallet.countDocuments({ userId: uid })]);
  if (!user?.email && count <= 1) return fail("last_sign_in_method");
  await SignInWallet.deleteOne({ _id: row._id });
  await auditWallet(uid, "signin_wallet_removed", row, context);
  return { ok: true };
}
