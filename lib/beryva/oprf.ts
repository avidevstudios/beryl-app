import { RistrettoPoint, hashToRistretto255 } from "@noble/curves/ed25519";
import { ed25519 } from "@noble/curves/ed25519";
import { sha512 } from "@noble/hashes/sha2";
import { concatBytes, utf8 } from "@/lib/beryva/keys/bytes";

/**
 * Phase I-4: the OPRF that keeps the Beryva PIN from being guessed offline
 * (docs/beryva-key-design.md section 4.3). RFC 9497, OPRF mode (0), suite
 * ristretto255-SHA512, built on @noble/curves' ristretto255 and checked
 * against the RFC's own test vectors (tests/beryva/oprf.test.ts).
 *
 * The browser blinds a value derived from the PIN; the server multiplies it
 * by its secret key for that device, without learning anything about the
 * PIN; the browser unblinds and hashes. Nobody can compute the result
 * without the server's key, so every guess goes through the server, which
 * counts it.
 *
 * Shared by the browser (blind, finalize) and the server (evaluate). No
 * secrets live in this file.
 */
const CONTEXT = concatBytes(utf8("OPRFV1-"), new Uint8Array([0x00]), utf8("-ristretto255-SHA512"));
const HASH_TO_GROUP_DST = concatBytes(utf8("HashToGroup-"), CONTEXT);
const ORDER = ed25519.CURVE.n;

function i2osp2(n: number): Uint8Array {
  return new Uint8Array([(n >> 8) & 0xff, n & 0xff]);
}

function scalarFromBytesLE(bytes: Uint8Array): bigint {
  let n = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) n = (n << 8n) | BigInt(bytes[i]!);
  return n;
}

function scalarToBytesLE(n: bigint): Uint8Array {
  const out = new Uint8Array(32);
  let v = n;
  for (let i = 0; i < 32; i++) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

function modInverse(a: bigint, m: bigint): bigint {
  let [oldR, r] = [((a % m) + m) % m, m];
  let [oldS, s] = [1n, 0n];
  while (r !== 0n) {
    const q = oldR / r;
    [oldR, r] = [r, oldR - q * r];
    [oldS, s] = [s, oldS - q * s];
  }
  if (oldR !== 1n) throw new Error("not invertible");
  return ((oldS % m) + m) % m;
}

/** A random non-zero scalar (64 random bytes reduced, so the bias is negligible). */
export function randomScalar(): bigint {
  const bytes = crypto.getRandomValues(new Uint8Array(64));
  const s = scalarFromBytesLE(bytes) % ORDER;
  bytes.fill(0);
  return s === 0n ? randomScalar() : s;
}

/** A new server key for one device (32 bytes, little-endian scalar). */
export function newOprfKey(): Uint8Array {
  return scalarToBytesLE(randomScalar());
}

export interface Blinded {
  blind: bigint;
  /** 32 bytes, sent to the server. */
  blindedElement: Uint8Array;
}

/** Browser. `blind` is only passed by the tests (the RFC's vectors). */
export function oprfBlind(input: Uint8Array, blind: bigint = randomScalar()): Blinded {
  const P = hashToRistretto255(input, { DST: HASH_TO_GROUP_DST }) as InstanceType<typeof RistrettoPoint>;
  if (P.equals(RistrettoPoint.ZERO)) throw new Error("invalid input");
  return { blind, blindedElement: P.multiply(blind).toRawBytes() };
}

/** Server. Throws on a malformed or identity element (never evaluated). */
export function oprfEvaluate(key: Uint8Array, blindedElement: Uint8Array): Uint8Array {
  const k = scalarFromBytesLE(key) % ORDER;
  if (k === 0n) throw new Error("bad key");
  const M = RistrettoPoint.fromHex(blindedElement);
  if (M.equals(RistrettoPoint.ZERO)) throw new Error("identity element");
  return M.multiply(k).toRawBytes();
}

/** Browser. The 64-byte result, high-entropy and only computable with the server's key. */
export function oprfFinalize(input: Uint8Array, blind: bigint, evaluatedElement: Uint8Array): Uint8Array {
  const Z = RistrettoPoint.fromHex(evaluatedElement);
  if (Z.equals(RistrettoPoint.ZERO)) throw new Error("identity element");
  const N = Z.multiply(modInverse(blind, ORDER)).toRawBytes();
  return sha512(concatBytes(i2osp2(input.length), input, i2osp2(N.length), N, utf8("Finalize")));
}

/** Tests: the RFC gives its key and blind as little-endian scalars. */
export const __oprfTest = { scalarFromBytesLE, scalarToBytesLE };
