import { verifyMessage, type Hex } from "viem";
import { createSiweMessage, generateSiweNonce, parseSiweMessage, validateSiweMessage } from "viem/siwe";
import { checksumAddress, normalizeEvmAddress } from "@/lib/beryva/address";
import { SEPOLIA_CHAIN_ID } from "@/lib/beryva/chains";
import { LINK_NONCE_TTL_MINUTES } from "@/lib/beryva/limits";
import { chainReader } from "@/server/beryva/chain-reader";
import { siweSite } from "@/server/beryva/config";

/**
 * Phase I-3: Sign-In with Ethereum (EIP-4361) for linking a wallet.
 *
 * Replaces Beryva's own "rough analog of EIP-4361" message
 * (apps/api/src/utils/wallet-signature.ts). Kept from Beryva: real
 * signature recovery through viem, never a shortcut. Added: the full
 * EIP-4361 format, so wallets show the site and warn on a mismatch;
 * domain, URI, chain, version and time checks on the server; and
 * smart-contract wallets (EIP-1271, plus ERC-6492 for wallets not
 * deployed yet), which Beryva didn't support.
 */

export const LINK_STATEMENT =
  "Link this wallet to your BitKorra account. This only proves you own it. BitKorra can't move anything from it and will never ask for your recovery phrase or private key.";

/** A short allowance for a phone or computer clock that runs a little fast. */
const CLOCK_SKEW_MS = 60_000;

export function newNonce(): string {
  return generateSiweNonce();
}

export function buildLinkMessage(params: { address: string; nonce: string; issuedAt: Date }): { message: string; expiresAt: Date } {
  const site = siweSite();
  const expiresAt = new Date(params.issuedAt.getTime() + LINK_NONCE_TTL_MINUTES * 60_000);
  const message = createSiweMessage({
    scheme: site.scheme,
    domain: site.domain,
    address: checksumAddress(params.address),
    statement: LINK_STATEMENT,
    uri: site.origin,
    version: "1",
    chainId: SEPOLIA_CHAIN_ID,
    nonce: params.nonce,
    issuedAt: params.issuedAt,
    expirationTime: expiresAt,
  });
  return { message, expiresAt };
}

export type LinkMessageProblem = "malformed" | "wrong_domain" | "wrong_uri" | "wrong_chain" | "expired" | "not_yet_valid";

export interface ParsedLinkMessage {
  /** Lowercased. */
  address: string;
  nonce: string;
}

/** Everything about a signed link message that can be checked without the database or the chain. */
export function checkLinkMessage(message: string, now: Date = new Date()): { ok: true; parsed: ParsedLinkMessage } | { ok: false; reason: LinkMessageProblem } {
  let fields: ReturnType<typeof parseSiweMessage>;
  try {
    fields = parseSiweMessage(message);
  } catch {
    return { ok: false, reason: "malformed" };
  }
  const { address, chainId, domain, nonce, uri, version, issuedAt, expirationTime } = fields;
  if (!address || !chainId || !domain || !nonce || !uri || version !== "1" || !issuedAt || !expirationTime) return { ok: false, reason: "malformed" };

  const site = siweSite();
  if (domain !== site.domain) return { ok: false, reason: "wrong_domain" };
  let origin: string;
  try {
    origin = new URL(uri).origin;
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (origin !== site.origin) return { ok: false, reason: "wrong_uri" };
  if (chainId !== SEPOLIA_CHAIN_ID) return { ok: false, reason: "wrong_chain" };
  if (expirationTime.getTime() <= now.getTime()) return { ok: false, reason: "expired" };
  if (issuedAt.getTime() > now.getTime() + CLOCK_SKEW_MS) return { ok: false, reason: "not_yet_valid" };
  // viem's own checks too (notBefore, scheme), as a second pair of eyes.
  if (!validateSiweMessage({ message: fields, domain: site.domain, nonce, scheme: site.scheme, time: now })) return { ok: false, reason: "malformed" };

  return { ok: true, parsed: { address: normalizeEvmAddress(address), nonce } };
}

/**
 * Did this address sign this message? Plain wallets: recovered offline.
 * Otherwise the chain is asked (EIP-1271 / ERC-6492); that can throw
 * ChainUnavailableError when the RPC is down.
 */
export async function verifyLinkSignature(address: string, message: string, signature: string): Promise<"eoa" | "contract" | null> {
  if (!/^0x[0-9a-fA-F]+$/.test(signature)) return null;
  const hex = signature as Hex;
  try {
    if (await verifyMessage({ address: checksumAddress(address), message, signature: hex })) return "eoa";
  } catch {
    // not a plain 65-byte signature: may still be a contract wallet's
  }
  return (await chainReader().isValidSignature(checksumAddress(address), message, hex)) ? "contract" : null;
}
