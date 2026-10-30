import { Address as BtcAddress, NETWORK as BTC_MAINNET, TEST_NETWORK } from "@scure/btc-signer";
import { getBase58Encoder } from "@solana/kit";
import { isAddress } from "viem";
import { parseWalletAddress } from "@/lib/beryva/address";
import { SEPOLIA_CHAIN_ID } from "@/lib/beryva/chains";
import { walletAsset, type WalletAssetKey } from "@/lib/beryva/networks";

/**
 * Phase I-5: is this a valid address to send this asset to? Checked the
 * same way in the browser (as people type) and on the server (which
 * decides). Per network:
 *
 * - ETH and USDC (Sepolia): EIP-55 checksum when mixed case, not the zero
 *   address, not a token contract (lib/beryva/address.ts).
 * - SOL (devnet): base58 that decodes to exactly 32 bytes, not a program.
 * - BTC (signet): a test network address (bech32 / bech32m `tb1…`, or
 *   base58 `m…`, `n…`, `2…`) whose checksum is right.
 *
 * An address that clearly belongs to another network (an Ethereum address
 * in the Bitcoin field, a Bitcoin mainnet address) gets a message naming
 * that network, so people know why it's refused.
 */
export type AddressCheck =
  | { ok: true; address: string }
  | { ok: false; reason: "empty" | "invalid" | "other_network" | "mainnet" | "not_wallet"; message: string };

export type AddressFamily = "evm" | "sol" | "btc";

export function familyOf(asset: WalletAssetKey): AddressFamily {
  return asset === "SOL" ? "sol" : asset === "BTC" ? "btc" : "evm";
}

/** Programs people might paste by mistake: sending coins to them loses them. */
const SOLANA_PROGRAMS = new Set([
  "11111111111111111111111111111111",
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  "ComputeBudget111111111111111111111111111111",
  "Vote111111111111111111111111111111111111111",
  "Stake11111111111111111111111111111111111111",
]);

export function isSolanaAddress(value: string): boolean {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)) return false;
  try {
    return getBase58Encoder().encode(value).length === 32;
  } catch {
    return false;
  }
}

function decodesAsBitcoin(value: string, network: typeof TEST_NETWORK): boolean {
  try {
    BtcAddress(network).decode(value);
    return true;
  } catch {
    return false;
  }
}

export function isBitcoinTestAddress(value: string): boolean {
  return decodesAsBitcoin(value, TEST_NETWORK);
}

/** What network a pasted address most likely belongs to (for the wrong-network message). */
export function guessAddressNetwork(raw: string): "evm" | "sol" | "btc" | "btc-mainnet" | null {
  const value = raw.trim();
  if (/^0x[0-9a-fA-F]{40}$/.test(value)) return "evm";
  if (isBitcoinTestAddress(value)) return "btc";
  if (decodesAsBitcoin(value, BTC_MAINNET)) return "btc-mainnet";
  if (isSolanaAddress(value)) return "sol";
  return null;
}

const NETWORK_WORDS: Record<"evm" | "sol" | "btc" | "btc-mainnet", string> = {
  evm: "an Ethereum address",
  sol: "a Solana address",
  btc: "a Bitcoin address",
  "btc-mainnet": "a Bitcoin mainnet address",
};

export function checkRecipientAddress(asset: WalletAssetKey, raw: string): AddressCheck {
  const value = raw.trim();
  const meta = walletAsset(asset);
  if (!meta) return { ok: false, reason: "invalid", message: "Pick what to send first." };
  if (!value) return { ok: false, reason: "empty", message: "Enter an address or a @username." };
  const family = familyOf(asset);
  const guess = guessAddressNetwork(value);

  if (family === "btc" && guess === "btc-mainnet") {
    return {
      ok: false,
      reason: "mainnet",
      message: "That's a Bitcoin mainnet address. BitKorra only sends test BTC on Bitcoin signet, so it can't go there.",
    };
  }
  if (guess && guess !== family && !(family === "btc" && guess === "btc")) {
    const wanted = family === "evm" ? "ETH or USDC" : family === "sol" ? "SOL" : "BTC";
    return {
      ok: false,
      reason: "other_network",
      message: `That's ${NETWORK_WORDS[guess]}, not one for ${meta.symbol}. Only ${wanted} can go to it.`,
    };
  }

  if (family === "evm") {
    if (!isAddress(value, { strict: false })) return { ok: false, reason: "invalid", message: "That isn't a valid Ethereum address. Check it was copied in full." };
    const parsed = parseWalletAddress(value, SEPOLIA_CHAIN_ID);
    if (!parsed.ok) return { ok: false, reason: /contract|zero/.test(parsed.message) ? "not_wallet" : "invalid", message: parsed.message };
    return { ok: true, address: parsed.address };
  }
  if (family === "sol") {
    if (!isSolanaAddress(value)) return { ok: false, reason: "invalid", message: "That isn't a valid Solana address. Check it was copied in full." };
    if (SOLANA_PROGRAMS.has(value)) return { ok: false, reason: "not_wallet", message: "That's a Solana program, not a wallet. Coins sent there are lost." };
    return { ok: true, address: value };
  }
  if (!isBitcoinTestAddress(value)) {
    return { ok: false, reason: "invalid", message: "That isn't a valid Bitcoin signet address. Check it starts with tb1 and was copied in full." };
  }
  // Bech32 addresses are case-insensitive; keep one form so comparisons work.
  return { ok: true, address: /^tb1/i.test(value) ? value.toLowerCase() : value };
}

/** Addresses are compared per network: EVM case-insensitively, the others exactly. */
export function sameAddress(asset: WalletAssetKey, a: string, b: string): boolean {
  return familyOf(asset) === "evm" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/** A Beryl username as typed in the recipient field ("@ann" or "ann"), or null if it isn't one. */
export function parseUsername(raw: string): string | null {
  const value = raw.trim().replace(/^@/, "").toLowerCase();
  if (!raw.trim().startsWith("@") && guessAddressNetwork(raw)) return null;
  return /^[a-z0-9._]{3,24}$/.test(value) ? value : null;
}
