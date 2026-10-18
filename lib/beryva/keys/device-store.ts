import type { SealedSlot } from "@/lib/beryva/keys/slots";

/**
 * Phase I-4: this browser's Beryva device record, in IndexedDB (used only
 * inside the key worker). One record per Beryl user, plus a staged one
 * while a device is being set up. The two CryptoKeys are non-extractable:
 * IndexedDB keeps them that way, so page code can use them but never read
 * their bytes.
 */
export interface DeviceRecord {
  /** `${userId}` for the current record, `${userId}:staged` while setting one up. */
  key: string;
  userId: string;
  deviceId: string;
  /** D: HMAC-SHA-256, non-extractable. */
  hmacKey: CryptoKey;
  /** E: ECDSA P-256 private key, non-extractable. */
  signKey: CryptoKey;
  /** E's public half, SPKI base64url (the server stores it). */
  signingPublicKey: string;
  /** Which wallet the PIN slot belongs to. */
  lockProofPublicKey: string | null;
  pinSlot: SealedSlot | null;
  /** Phase I-5: the passkey gate slot (a passkey without PRF confirms sends on this device). */
  gateSlot?: SealedSlot | null;
  createdAt: number;
}

const DB_NAME = "beryva-keys";
const STORE = "devices";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: "key" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(req.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  } finally {
    db.close();
  }
}

export async function getDevice(key: string): Promise<DeviceRecord | null> {
  return ((await tx("readonly", (s) => s.get(key))) as DeviceRecord | undefined) ?? null;
}

export async function putDevice(record: DeviceRecord): Promise<void> {
  await tx("readwrite", (s) => s.put(record));
}

export async function deleteDevice(key: string): Promise<void> {
  await tx("readwrite", (s) => s.delete(key));
}
