import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { oprfKeyEncryptionKey } from "@/server/beryva/config";
import { buf, fromB64u, toB64u, utf8 } from "@/lib/beryva/keys/bytes";
import type { EncryptedKey } from "@/models/beryva/BeryvaDevice";

/**
 * Phase I-4: server-side crypto for the Beryva lock. The OPRF keys are
 * stored encrypted with BERYVA_OPRF_KEY_ENCRYPTION_KEY (AES-256-GCM, bound
 * to the user and device), and device signatures are checked with
 * WebCrypto. Nothing here can open a wallet.
 */
export class MissingServerKeyError extends Error {
  constructor() {
    super("BERYVA_OPRF_KEY_ENCRYPTION_KEY isn't set.");
    this.name = "MissingServerKeyError";
  }
}

function serverKey(): Buffer {
  const key = oprfKeyEncryptionKey();
  if (!key) throw new MissingServerKeyError();
  return Buffer.from(key);
}

const aad = (userId: string, deviceId: string) => Buffer.from(`beryva-oprf-key-v1|${userId}|${deviceId}`, "utf8");

export function encryptOprfKey(key: Uint8Array, userId: string, deviceId: string): EncryptedKey {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", serverKey(), iv);
  cipher.setAAD(aad(userId, deviceId));
  const ct = Buffer.concat([cipher.update(key), cipher.final()]);
  return { iv: iv.toString("base64url"), ct: ct.toString("base64url"), tag: cipher.getAuthTag().toString("base64url") };
}

export function decryptOprfKey(enc: EncryptedKey, userId: string, deviceId: string): Uint8Array {
  const decipher = createDecipheriv("aes-256-gcm", serverKey(), Buffer.from(enc.iv, "base64url"));
  decipher.setAAD(aad(userId, deviceId));
  decipher.setAuthTag(Buffer.from(enc.tag, "base64url"));
  return new Uint8Array(Buffer.concat([decipher.update(Buffer.from(enc.ct, "base64url")), decipher.final()]));
}

export function randomChallenge(): string {
  return toB64u(new Uint8Array(randomBytes(32)));
}

/** A device's ECDSA P-256 signature (WebCrypto's raw r||s form) over `message`, by its SPKI public key. */
export async function verifyDeviceSignature(spkiB64u: string, message: string, signatureB64u: string): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey("spki", buf(fromB64u(spkiB64u)), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, buf(fromB64u(signatureB64u)), buf(utf8(message)));
  } catch {
    return false;
  }
}

/** True when the SPKI bytes are a P-256 public key WebCrypto accepts. */
export async function isDevicePublicKey(spkiB64u: string): Promise<boolean> {
  try {
    await crypto.subtle.importKey("spki", buf(fromB64u(spkiB64u)), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    return true;
  } catch {
    return false;
  }
}
