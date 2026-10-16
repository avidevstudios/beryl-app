import { getAddress, isAddress, zeroAddress } from "viem";
import { SEPOLIA_CHAIN_ID } from "@/lib/beryva/chains";
import { findAssetByToken } from "@/lib/beryva/assets";

/**
 * Phase I-3: EVM address helpers.
 *
 * From Beryva (packages/web3/src/evm/client.ts and wallet/transfer.ts).
 * Changed: Beryva's isValidEvmAddress was a plain regex that accepted a
 * mixed-case address with a wrong checksum; here mixed case must pass the
 * EIP-55 checksum (all-lowercase or all-uppercase is accepted, as EIP-55
 * says). parseRecipientAddress became parseWalletAddress with the same
 * rules, and errors are plain values instead of thrown classes.
 */

export function isValidEvmAddress(address: string): boolean {
  return isAddress(address.trim(), { strict: true });
}

/** EVM addresses are case-insensitive: store and compare them lowercased. */
export function normalizeEvmAddress(address: string): string {
  return address.trim().toLowerCase();
}

/** EIP-55 checksummed form, for display and for messages wallets sign. */
export function checksumAddress(address: string): `0x${string}` {
  return getAddress(address.trim());
}

/** 0x1234…abcd (the full address stays available for copy). */
export function shortenAddress(address: string): string {
  const a = address.trim();
  return a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a;
}

export type ParsedAddress = { ok: true; address: string } | { ok: false; message: string };

/** A wallet address someone typed or a wallet gave us: valid, not the zero address, not a token contract. Lowercased. */
export function parseWalletAddress(raw: string, chainId: number = SEPOLIA_CHAIN_ID): ParsedAddress {
  const value = raw.trim();
  if (!isValidEvmAddress(value)) {
    return { ok: false, message: "Enter a valid 0x address. If it has capital letters, check it was copied exactly." };
  }
  const address = normalizeEvmAddress(value);
  if (address === zeroAddress) return { ok: false, message: "That's the zero address, not a wallet." };
  if (findAssetByToken(chainId, address)) return { ok: false, message: "That's a token contract, not a wallet." };
  return { ok: true, address };
}
