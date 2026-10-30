import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Phase W-2: paid media on IPFS is encrypted, and only the server holds the
 * key. Envelope encryption with AES-256-GCM:
 *
 * - each file gets its own random 256-bit key and 96-bit nonce; the file is
 *   sealed with it, bound (as additional data) to its paid post and position,
 *   so a ciphertext can't be swapped for another post's;
 * - that key is sealed with the server's content key (IPFS_CONTENT_KEY) and
 *   stored in the database next to the CID; the content key itself is never
 *   stored or logged.
 *
 * What's on IPFS is ciphertext anyone can fetch but nobody can read without
 * the server. Changing IPFS_CONTENT_KEY makes existing paid media unreadable,
 * so it's set once (docs/beryva.md).
 */
const DEV_KEY = Buffer.from("beryl-dev-only-ipfs-content-key!", "utf8");

export class ContentKeyError extends Error {}

export function contentKey(): Buffer {
  const raw = process.env.IPFS_CONTENT_KEY?.trim();
  if (raw) {
    const key = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
    if (key.length !== 32) throw new ContentKeyError("IPFS_CONTENT_KEY must be 32 bytes (64 hex characters).");
    return key;
  }
  if (process.env.NODE_ENV === "production") throw new ContentKeyError("IPFS_CONTENT_KEY isn't set.");
  return DEV_KEY;
}

function seal(key: Buffer, plaintext: Uint8Array, aad: string): { iv: Buffer; sealed: Buffer } {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(aad, "utf8"));
  const body = Buffer.concat([c.update(plaintext), c.final()]);
  return { iv, sealed: Buffer.concat([body, c.getAuthTag()]) };
}

function open(key: Buffer, iv: Buffer, sealed: Uint8Array, aad: string): Buffer {
  if (sealed.length < 16) throw new ContentKeyError("Ciphertext too short.");
  const d = createDecipheriv("aes-256-gcm", key, iv);
  d.setAAD(Buffer.from(aad, "utf8"));
  const buf = Buffer.from(sealed);
  d.setAuthTag(buf.subarray(buf.length - 16));
  return Buffer.concat([d.update(buf.subarray(0, buf.length - 16)), d.final()]);
}

const fileAad = (paidPostId: string, index: number) => `beryl-paid-media:${paidPostId}:${index}`;

export interface EncryptedMedia {
  /** What goes to IPFS. */
  ciphertext: Buffer;
  /** Base64, stored with the CID. */
  iv: string;
  wrappedKey: string;
}

export function encryptMedia(plaintext: Uint8Array, paidPostId: string, index: number): EncryptedMedia {
  const fileKey = randomBytes(32);
  try {
    const file = seal(fileKey, plaintext, fileAad(paidPostId, index));
    const wrapped = seal(contentKey(), fileKey, `${fileAad(paidPostId, index)}:key`);
    return { ciphertext: file.sealed, iv: file.iv.toString("base64"), wrappedKey: Buffer.concat([wrapped.iv, wrapped.sealed]).toString("base64") };
  } finally {
    fileKey.fill(0);
  }
}

/** Throws when anything was changed (the ciphertext, the key, the post or the position). */
export function decryptMedia(ciphertext: Uint8Array, m: { iv: string; wrappedKey: string }, paidPostId: string, index: number): Buffer {
  const wrapped = Buffer.from(m.wrappedKey, "base64");
  const fileKey = open(contentKey(), wrapped.subarray(0, 12), wrapped.subarray(12), `${fileAad(paidPostId, index)}:key`);
  try {
    return open(fileKey, Buffer.from(m.iv, "base64"), ciphertext, fileAad(paidPostId, index));
  } finally {
    fileKey.fill(0);
  }
}
