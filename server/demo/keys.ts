import { hkdf } from "@noble/hashes/hkdf";
import { sha256 } from "@noble/hashes/sha2";
import { entropyToMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { deriveWallet, type DerivedWallet } from "@/lib/beryva/keys/derive";
import { utf8 } from "@/lib/beryva/keys/bytes";

/**
 * Phase DEMO: the demo pool's keys, held by the BitKorra server and used
 * for demo accounts only. Real people's wallets never come near this file:
 * their keys are made and used in their browser (docs/beryva-key-design.md).
 *
 * `DEMO_WALLET_SEED` (32 random bytes, hex) is the one secret. Each slot's
 * 12 words come from it with HKDF, so the owner can import any slot into
 * MetaMask or Phantom (npm run demo:pool -- words <slot>) to check it or
 * top it up by hand. Test coins only: the pool never holds anything real.
 */
export class DemoSeedMissingError extends Error {
  constructor() {
    super("DEMO_WALLET_SEED isn't set (32 random bytes as hex).");
    this.name = "DemoSeedMissingError";
  }
}

export function demoSeed(): Uint8Array | null {
  const hex = process.env.DEMO_WALLET_SEED?.trim();
  if (!hex || !/^[0-9a-fA-F]{64,128}$/.test(hex) || hex.length % 2 !== 0) return null;
  return Uint8Array.from(Buffer.from(hex, "hex"));
}

export function demoSigningConfigured(): boolean {
  return demoSeed() !== null;
}

/** A slot's 16 bytes of entropy (12 words). Callers wipe it after use. */
export function slotEntropy(index: number, seed: Uint8Array | null = demoSeed()): Uint8Array {
  if (!seed) throw new DemoSeedMissingError();
  if (!Number.isInteger(index) || index < 0) throw new Error("bad slot");
  return hkdf(sha256, seed, utf8("bitkorra demo pool"), utf8(`slot ${index}`), 16);
}

/** A slot's public addresses and lock-proof key (what the database stores). */
export function slotWallet(index: number, seed: Uint8Array | null = demoSeed()): DerivedWallet {
  const entropy = slotEntropy(index, seed);
  try {
    return deriveWallet(entropy);
  } finally {
    entropy.fill(0);
  }
}

/** The slot's 12 words, for the owner's command line only. */
export function slotWords(index: number, seed: Uint8Array | null = demoSeed()): string {
  const entropy = slotEntropy(index, seed);
  try {
    return entropyToMnemonic(entropy, wordlist);
  } finally {
    entropy.fill(0);
  }
}
