import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { TOTP } from "@/lib/admin/config";

/**
 * Phase A-1: crypto for the admin console's step-up. Node's own crypto
 * only, no extra library:
 * - authenticator codes (TOTP, RFC 6238, HMAC-SHA1, 6 digits, 30 seconds),
 *   checked against the RFC's own test vectors in tests/admin-auth.test.ts;
 * - the TOTP secret encrypted at rest (AES-256-GCM under ADMIN_SECRET_KEY,
 *   bound to the admin);
 * - hashes of the session token and the one-time setup code (the database
 *   never holds anything that works on its own).
 */

export class MissingAdminKeyError extends Error {
  constructor() {
    super("ADMIN_SECRET_KEY isn't set.");
    this.name = "MissingAdminKeyError";
  }
}

/**
 * ADMIN_SECRET_KEY: 32 random bytes as hex or base64 (server-only).
 * Required in production. Development and tests use a fixed key without
 * it (never use that with real admins).
 */
function adminKey(): Buffer {
  const raw = process.env.ADMIN_SECRET_KEY?.trim();
  if (raw) {
    const bytes = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
    if (bytes.length === 32) return bytes;
    throw new MissingAdminKeyError();
  }
  if (process.env.NODE_ENV === "production") throw new MissingAdminKeyError();
  return Buffer.from("beryl-admin-development-only-key", "utf8");
}

export interface SealedSecret {
  iv: string;
  ct: string;
  tag: string;
}

const aad = (userId: string) => Buffer.from(`beryl-admin-totp-v1|${userId}`, "utf8");

export function sealSecret(secret: Buffer, userId: string): SealedSecret {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", adminKey(), iv);
  cipher.setAAD(aad(userId));
  const ct = Buffer.concat([cipher.update(secret), cipher.final()]);
  return { iv: iv.toString("base64url"), ct: ct.toString("base64url"), tag: cipher.getAuthTag().toString("base64url") };
}

export function openSecret(sealed: SealedSecret, userId: string): Buffer {
  const decipher = createDecipheriv("aes-256-gcm", adminKey(), Buffer.from(sealed.iv, "base64url"));
  decipher.setAAD(aad(userId));
  decipher.setAuthTag(Buffer.from(sealed.tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(sealed.ct, "base64url")), decipher.final()]);
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

/** The one-time setup code `npm run admin:grant` prints: 10 characters, no look-alikes (0/O, 1/I/L). */
export function newSetupCode(): string {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < 10; i++) out += alphabet[randomInt(alphabet.length)];
  return `${out.slice(0, 5)}-${out.slice(5)}`;
}

export function normalizeSetupCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Constant-time compare of two hex hashes. */
export function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

// ---------------------------------------------------------------------------
// TOTP (RFC 6238 on RFC 4226 HOTP)

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer {
  const clean = text.toUpperCase().replace(/[\s=]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = BASE32.indexOf(ch);
    if (i < 0) throw new Error("Not base32.");
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** A new authenticator secret: 20 random bytes (160 bits, RFC 4226's recommendation). */
export function newTotpSecret(): Buffer {
  return randomBytes(20);
}

/** The HOTP value for one counter, as a zero-padded string (RFC 4226 section 5.3). */
export function hotp(secret: Buffer, counter: number, digits: number = TOTP.digits, algorithm: "sha1" | "sha256" | "sha512" = "sha1"): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac(algorithm, secret).update(msg).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  const code = ((mac[offset]! & 0x7f) << 24) | (mac[offset + 1]! << 16) | (mac[offset + 2]! << 8) | mac[offset + 3]!;
  return String(code % 10 ** digits).padStart(digits, "0");
}

export function totpStep(atMs: number = Date.now()): number {
  return Math.floor(atMs / 1000 / TOTP.periodSeconds);
}

/**
 * Checks a 6-digit code against the steps around now (TOTP.window either
 * way, for clock drift). Returns the step that matched, so the caller can
 * refuse that step and any older one next time (a code works once).
 */
export function verifyTotp(secret: Buffer, code: string, opts: { atMs?: number; afterStep?: number } = {}): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const now = totpStep(opts.atMs);
  for (let step = now - TOTP.window; step <= now + TOTP.window; step++) {
    if (opts.afterStep !== undefined && step <= opts.afterStep) continue;
    const expected = Buffer.from(hotp(secret, step));
    if (timingSafeEqual(expected, Buffer.from(code))) return step;
  }
  return null;
}

/** The otpauth:// link an authenticator app reads from the QR code. */
export function otpauthUri(secret: Buffer, account: string, issuer = "BitKorra admin"): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${base32Encode(secret)}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${TOTP.digits}&period=${TOTP.periodSeconds}`;
}
