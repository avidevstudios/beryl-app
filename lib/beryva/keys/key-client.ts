"use client";

import { wipe } from "@/lib/beryva/keys/bytes";
import type { DeviceInfo, KeyRequest, KeyResponse, PublicWallet } from "@/lib/beryva/keys/worker-protocol";
import type { SealedSlot } from "@/lib/beryva/keys/slots";
import type { SignRequest, SignResult } from "@/lib/beryva/keys/sign";

/**
 * Phase I-4: the page's side of the key worker. Only the Beryva key pages
 * (/wallet/keys/…) use it. Each call is one message; the worker answers
 * with public values only.
 */
let worker: Worker | null = null;
let nextId = 1;
const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

/**
 * Key pages enforce Trusted Types (lib/security/headers.ts). The worker's
 * script URL goes through this default policy, which only accepts Beryl's
 * own built scripts.
 */
function allowWorkerScriptUrl() {
  const tt = (window as unknown as { trustedTypes?: { defaultPolicy: unknown; createPolicy: (n: string, p: object) => unknown } }).trustedTypes;
  if (!tt || tt.defaultPolicy) return;
  tt.createPolicy("default", {
    createScriptURL: (input: string) => {
      const url = new URL(input, window.location.href);
      return url.origin === window.location.origin && url.pathname.startsWith("/_next/static/") ? url.href : null;
    },
  });
}

function getWorker(): Worker {
  if (worker) return worker;
  allowWorkerScriptUrl();
  worker = new Worker(new URL("./key-worker.ts", import.meta.url), { name: "beryva-keys" });
  worker.addEventListener("message", (event: MessageEvent<KeyResponse>) => {
    const msg = event.data;
    const entry = waiting.get(msg.id);
    if (!entry) return;
    waiting.delete(msg.id);
    if (msg.ok) entry.resolve(msg.result);
    else entry.reject(new Error(msg.error));
  });
  worker.addEventListener("error", () => {
    for (const entry of waiting.values()) entry.reject(new Error("The wallet's secure worker stopped. Reload the page."));
    waiting.clear();
  });
  return worker;
}

function call<T>(req: KeyRequest): Promise<T> {
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
    getWorker().postMessage({ id, req });
  });
}

/** Drops everything the worker holds and stops it (on lock, leaving the page, or after a flow). */
export function stopKeyWorker() {
  if (!worker) return;
  worker.postMessage({ id: 0, req: { op: "wipe" } });
  worker.terminate();
  worker = null;
  for (const entry of waiting.values()) entry.reject(new Error("Stopped."));
  waiting.clear();
}

export const keys = {
  deviceInfo: (userId: string, staged = false) => call<DeviceInfo | null>({ op: "device.info", userId, staged }),
  createDevice: (userId: string) => call<{ deviceId: string; signingPublicKey: string }>({ op: "device.create", userId }),
  commitDevice: (userId: string) => call<{ previousDeviceId: string | null }>({ op: "device.commit", userId }),
  discardDevice: (userId: string) => call<null>({ op: "device.discard", userId }),
  forgetDevice: (userId: string) => call<null>({ op: "device.forget", userId }),
  deviceSign: (userId: string, message: string, staged = false) => call<{ signature: string }>({ op: "device.sign", userId, staged, message }),
  createWallet: () => call<PublicWallet & { words: string[] }>({ op: "wallet.create" }),
  restoreWallet: (words: string) =>
    call<({ ok: true } & PublicWallet) | { ok: false; reason: "count" | "unknown_word" | "checksum"; word: string | null }>({ op: "wallet.restore", words }),
  words: () => call<{ words: string[] }>({ op: "wallet.words" }),
  publicWallet: () => call<PublicWallet>({ op: "wallet.public" }),
  pinBlind: (userId: string, pin: string, staged = false) => call<{ blinded: string }>({ op: "pin.blind", userId, staged, pin }),
  pinSeal: (userId: string, evaluated: string, staged = false) => call<{ ok: true }>({ op: "pin.seal", userId, staged, evaluated }),
  pinOpen: (userId: string, evaluated: string) => call<{ ok: boolean }>({ op: "pin.open", userId, evaluated }),
  signProof: (message: string) => call<{ signature: string }>({ op: "proof.sign", message }),
  async passkeySeal(userId: string, prf: Uint8Array, credentialId: string) {
    try {
      return await call<{ slot: SealedSlot }>({ op: "passkey.seal", userId, prf, credentialId });
    } finally {
      wipe(prf);
    }
  },
  async passkeyOpen(userId: string, prf: Uint8Array, credentialId: string, slot: SealedSlot, lockProofPublicKey: string) {
    try {
      return await call<{ ok: boolean }>({ op: "passkey.open", userId, prf, credentialId, slot, lockProofPublicKey });
    } finally {
      wipe(prf);
    }
  },
  // Phase I-5
  signTx: (req: SignRequest) => call<SignResult>({ op: "tx.sign", req }),
  btcChange: () => call<{ address: string }>({ op: "wallet.btcChange" }),
  gateBlind: (userId: string) => call<{ blinded: string }>({ op: "gate.blind", userId }),
  gateSeal: (userId: string, evaluated: string) => call<{ ok: true }>({ op: "gate.seal", userId, evaluated }),
  gateOpen: (userId: string, evaluated: string) => call<{ ok: boolean }>({ op: "gate.open", userId, evaluated }),
  wipe: () => call<null>({ op: "wipe" }),
};
