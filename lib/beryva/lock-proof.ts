import { p256 } from "@noble/curves/p256";
import { sha256 } from "@noble/hashes/sha2";
import { fromHex, utf8 } from "@/lib/beryva/keys/bytes";

/**
 * Phase I-4: what the browser signs to prove something to the server
 * (docs/beryva-key-design.md section 4.3). Shared by the browser and the
 * server; no secrets live here.
 *
 * - Lock proof (P-256 key derived from the phrase): "I opened the wallet".
 *   Only someone holding the phrase (through the PIN, a passkey or the
 *   phrase itself) can make it.
 * - Device signature (this device's non-extractable ECDSA P-256 key E):
 *   "this request comes from this device".
 */
export type ProofPurpose =
  | "unlock"
  | "show_phrase"
  | "change_pin"
  | "new_pin"
  | "add_passkey"
  | "setup"
  | "add_device"
  | "cancel_start_over";

export function lockProofMessage(p: { purpose: ProofPurpose; userId: string; challengeId: string; challenge: string }): string {
  return `beryva-lock-proof-v1\n${p.purpose}\n${p.userId}\n${p.challengeId}\n${p.challenge}`;
}

export function signLockProof(privateKey: Uint8Array, message: string): string {
  return p256.sign(sha256(utf8(message)), privateKey).toCompactHex();
}

export function verifyLockProof(publicKeyHex: string, message: string, signatureHex: string): boolean {
  try {
    return p256.verify(fromHex(signatureHex), sha256(utf8(message)), fromHex(publicKeyHex));
  } catch {
    return false;
  }
}

export function deviceMessage(p: { purpose: string; userId: string; deviceId: string; challengeId: string; challenge: string; payload?: string }): string {
  return `beryva-device-v1\n${p.purpose}\n${p.userId}\n${p.deviceId}\n${p.challengeId}\n${p.challenge}\n${p.payload ?? ""}`;
}
