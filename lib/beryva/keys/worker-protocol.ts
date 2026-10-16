import type { WalletAddresses } from "@/lib/beryva/networks";
import type { SealedSlot } from "@/lib/beryva/keys/slots";

/** Phase I-4: messages between the page and the key worker (lib/beryva/keys/key-worker.ts). */
export type KeyRequest =
  | { op: "device.info"; userId: string; staged?: boolean }
  | { op: "device.create"; userId: string }
  | { op: "device.commit"; userId: string }
  | { op: "device.discard"; userId: string }
  | { op: "device.forget"; userId: string }
  | { op: "device.sign"; userId: string; staged?: boolean; message: string }
  | { op: "wallet.create" }
  | { op: "wallet.restore"; words: string }
  | { op: "wallet.words" }
  | { op: "wallet.public" }
  | { op: "pin.blind"; userId: string; staged?: boolean; pin: string }
  | { op: "pin.seal"; userId: string; staged?: boolean; evaluated: string }
  | { op: "pin.open"; userId: string; evaluated: string }
  | { op: "proof.sign"; message: string }
  | { op: "passkey.seal"; userId: string; prf: Uint8Array; credentialId: string }
  | { op: "passkey.open"; userId: string; prf: Uint8Array; credentialId: string; slot: SealedSlot; lockProofPublicKey: string }
  | { op: "wipe" };

export type KeyResponse = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string };

export interface DeviceInfo {
  deviceId: string;
  signingPublicKey: string;
  hasPinSlot: boolean;
  lockProofPublicKey: string | null;
}

export interface PublicWallet {
  addresses: WalletAddresses;
  lockProofPublicKey: string;
}
