import { argon2idAsync } from "@noble/hashes/argon2";
import { sha256 } from "@noble/hashes/sha2";
import { buf, fromB64u, toB64u, utf8, wipe } from "@/lib/beryva/keys/bytes";

/**
 * Phase I-4: key slots (docs/beryva-key-design.md sections 3 and 4). A slot
 * is the phrase's entropy encrypted with AES-256-GCM under a key that one
 * unlock method produces:
 *
 * - device slot (this device only, IndexedDB):
 *   HKDF(HMAC(D, OPRF(k_device, Argon2id(PIN)))), where D is this device's
 *   non-extractable HMAC key and k_device is the server's key for it;
 * - passkey slot (stored on the server): HKDF(the passkey's PRF output).
 *
 * The additional data binds a slot to its user, wallet and device or
 * passkey, so a slot copied anywhere else fails to open. Uses WebCrypto,
 * which keeps every derived key non-extractable. Runs in the key worker.
 */
export interface SealedSlot {
  v: 1;
  iv: string;
  ct: string;
}

/** OWASP's minimum for Argon2id. Extra cost on top of the server-side OPRF (section 4.3). */
export const PIN_ARGON2 = { m: 19 * 1024, t: 2, p: 1, dkLen: 32 } as const;

export const PIN_LENGTH = 6;

/** Refused at setup and on change (section 4.3). */
const COMMON_PINS = new Set([
  "123123", "121212", "112233", "101010", "696969", "159753", "147258", "102030", "123321", "131313", "202020",
  "200000", "520520", "998877", "131420", "520131", "100200", "123654", "789456", "456789", "147852", "258456",
]);

export type PinProblem = "length" | "digits" | "repeated" | "sequence" | "common";

export function pinProblem(pin: string): PinProblem | null {
  if (pin.length !== PIN_LENGTH) return "length";
  if (!/^\d+$/.test(pin)) return "digits";
  if (/^(\d)\1+$/.test(pin)) return "repeated";
  const steps = new Set([...pin].slice(1).map((c, i) => (Number(c) - Number(pin[i]) + 10) % 10));
  if (steps.size === 1 && (steps.has(1) || steps.has(9))) return "sequence";
  if (COMMON_PINS.has(pin)) return "common";
  return null;
}

/** Argon2id of the PIN, salted with the user and device. Runs before the OPRF. */
export async function stretchPin(pin: string, userId: string, deviceId: string): Promise<Uint8Array> {
  const pinBytes = utf8(pin);
  const salt = sha256(utf8(`beryva-pin-v1|${userId}|${deviceId}`));
  try {
    return await argon2idAsync(pinBytes, salt, { ...PIN_ARGON2, asyncTick: 25 });
  } finally {
    wipe(pinBytes);
  }
}

async function hkdfAesKey(ikm: Uint8Array, info: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", buf(ikm), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: buf(utf8("beryva")), info: buf(utf8(info)) },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

/** The device slot's key: needs this device's D and the server's OPRF answer. */
export async function deviceSlotKey(deviceHmacKey: CryptoKey, oprfOutput: Uint8Array): Promise<CryptoKey> {
  const mixed = new Uint8Array(await crypto.subtle.sign("HMAC", deviceHmacKey, buf(oprfOutput)));
  try {
    return await hkdfAesKey(mixed, "beryva device slot v1");
  } finally {
    wipe(mixed);
  }
}

/**
 * Phase I-5: the passkey gate slot's key (docs/beryva-key-design.md 4.2),
 * for a device whose passkey has no PRF. Same shape as the device slot,
 * with its own OPRF key on the server, which answers only after a valid
 * passkey signature, never after a PIN guess.
 */
export async function gateSlotKey(deviceHmacKey: CryptoKey, oprfOutput: Uint8Array): Promise<CryptoKey> {
  const mixed = new Uint8Array(await crypto.subtle.sign("HMAC", deviceHmacKey, buf(oprfOutput)));
  try {
    return await hkdfAesKey(mixed, "beryva gate slot v1");
  } finally {
    wipe(mixed);
  }
}

/** Phase I-5: the gate's OPRF input. Not a secret (the secret is D and the server's key); blinded anyway. */
export function gateInput(userId: string, deviceId: string): Uint8Array {
  return sha256(utf8(`beryva-gate-v1|${userId}|${deviceId}`));
}

/** The passkey slot's key: needs the passkey's PRF output. */
export function passkeySlotKey(prfOutput: Uint8Array): Promise<CryptoKey> {
  return hkdfAesKey(prfOutput, "beryva passkey slot v1");
}

export function slotAad(p: { userId: string; lockProofPublicKey: string; kind: "device" | "passkey" | "gate"; id: string }): Uint8Array {
  return utf8(`beryva-slot-v1|${p.userId}|${p.lockProofPublicKey}|${p.kind}|${p.id}`);
}

export async function sealSlot(key: CryptoKey, entropy: Uint8Array, aad: Uint8Array): Promise<SealedSlot> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: buf(iv), additionalData: buf(aad) }, key, buf(entropy)));
  return { v: 1, iv: toB64u(iv), ct: toB64u(ct) };
}

/** The entropy, or null when the key is wrong (a wrong PIN, another device or passkey). */
export async function openSlot(key: CryptoKey, slot: SealedSlot, aad: Uint8Array): Promise<Uint8Array | null> {
  if (slot.v !== 1) return null;
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: buf(fromB64u(slot.iv)), additionalData: buf(aad) }, key, buf(fromB64u(slot.ct)));
    return new Uint8Array(plain);
  } catch {
    return null;
  }
}
