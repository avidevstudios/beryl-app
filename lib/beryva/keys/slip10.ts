import { hmac } from "@noble/hashes/hmac";
import { sha512 } from "@noble/hashes/sha2";
import { concatBytes, utf8, wipe } from "@/lib/beryva/keys/bytes";

/**
 * Phase I-4: SLIP-0010 key derivation for ed25519 (Solana), written here
 * on @noble/hashes instead of adding a library (owner decision, 2026-10-16).
 * For ed25519 every level is hardened. Checked against SLIP-0010's own test
 * vectors and against Phantom's address for a known phrase
 * (tests/beryva/derivation.test.ts).
 *
 * https://github.com/satoshilabs/slips/blob/master/slip-0010.md
 */
const HARDENED = 0x80000000;

export function parseHardenedPath(path: string): number[] {
  const parts = path.split("/");
  if (parts[0] !== "m") throw new Error("A path starts with m");
  return parts.slice(1).map((part) => {
    if (!/^\d+'$/.test(part)) throw new Error("ed25519 needs every level hardened (')");
    const index = Number(part.slice(0, -1));
    if (index >= HARDENED) throw new Error("index too large");
    return index + HARDENED;
  });
}

/** The 32-byte ed25519 private key (seed) at `path`. The caller wipes it after use. */
export function slip10Ed25519(seed: Uint8Array, path: string): Uint8Array {
  let I = hmac(sha512, utf8("ed25519 seed"), seed);
  let key = I.slice(0, 32);
  let chainCode = I.slice(32);
  wipe(I);
  for (const index of parseHardenedPath(path)) {
    const data = concatBytes(new Uint8Array([0]), key, new Uint8Array([(index >>> 24) & 0xff, (index >>> 16) & 0xff, (index >>> 8) & 0xff, index & 0xff]));
    I = hmac(sha512, chainCode, data);
    wipe(data, key, chainCode);
    key = I.slice(0, 32);
    chainCode = I.slice(32);
    wipe(I);
  }
  wipe(chainCode);
  return key;
}
