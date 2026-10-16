"use client";

import { api, ApiError } from "@/lib/api-client";
import { keys } from "@/lib/beryva/keys/key-client";
import { createPasskey, getPasskey } from "@/lib/beryva/keys/webauthn";
import { deviceMessage, lockProofMessage, type ProofPurpose } from "@/lib/beryva/lock-proof";
import type { SealedSlot } from "@/lib/beryva/keys/slots";
import type { WalletAddresses } from "@/lib/beryva/networks";
import type { DeviceStatusView } from "@/types/beryva";

/**
 * Phase I-4: the Beryva lock's steps, as the key pages run them: each one
 * talks to the server (challenges, PIN answers, proofs, passkeys) and to
 * the key worker (which holds the secrets). See docs/beryva-key-design.md
 * section 6 for the flows.
 */
type Challenge = { challengeId: string; challenge: string };
export type PinIntent = "unlock" | "show_phrase" | "change_pin" | "add_passkey" | "new_pin";
export type PasskeyIntent = "unlock" | "show_phrase" | "change_pin" | "add_device" | "add_passkey";

const challenge = (purpose: "pin" | "device" | "setup", deviceId?: string) => api.post<Challenge>("/api/beryva/keys/challenge", { purpose, deviceId });

async function signProof(purpose: ProofPurpose, userId: string, ch: Challenge): Promise<string> {
  return (await keys.signProof(lockProofMessage({ purpose, userId, challengeId: ch.challengeId, challenge: ch.challenge }))).signature;
}

export type PinTryResult = { ok: true } | { ok: false; wrongPin: true; device: DeviceStatusView };

/**
 * One PIN try on this device. For "new_pin" the PIN is being set: the
 * worker seals the opened wallet with it. Otherwise the worker opens this
 * device's slot; a wrong PIN is reported at once so the lockout applies.
 * On success the server gets the lock proof, which resets the count.
 */
export async function pinTry(p: { userId: string; deviceId: string; pin: string; intent: PinIntent; staged?: boolean; proof?: boolean }): Promise<PinTryResult> {
  const ch = await challenge("pin", p.deviceId);
  const { blinded } = await keys.pinBlind(p.userId, p.pin, p.staged);
  const message = deviceMessage({ purpose: "pin", userId: p.userId, deviceId: p.deviceId, challengeId: ch.challengeId, challenge: ch.challenge, payload: `${p.intent}|${blinded}` });
  const { signature } = await keys.deviceSign(p.userId, message, p.staged);
  const ev = await api.post<{ evaluated: string; proofChallengeId: string; proofChallenge: string }>("/api/beryva/keys/pin", {
    deviceId: p.deviceId,
    challengeId: ch.challengeId,
    blinded,
    intent: p.intent,
    signature,
  });
  if (p.intent === "new_pin") {
    await keys.pinSeal(p.userId, ev.evaluated, p.staged);
  } else {
    const opened = await keys.pinOpen(p.userId, ev.evaluated);
    if (!opened.ok) {
      const res = await api.post<{ device: DeviceStatusView }>("/api/beryva/keys/pin/failed", { deviceId: p.deviceId, proofChallengeId: ev.proofChallengeId });
      return { ok: false, wrongPin: true, device: res.device };
    }
  }
  if (p.proof !== false) {
    const proofCh = { challengeId: ev.proofChallengeId, challenge: ev.proofChallenge };
    await api.post("/api/beryva/keys/proof", { challengeId: proofCh.challengeId, signature: await signProof(p.intent as ProofPurpose, p.userId, proofCh) });
  }
  return { ok: true };
}

/** A passkey prompt. For intents that need the wallet, the worker opens the passkey's slot with its PRF output. */
export async function passkeyTry(p: { userId: string; intent: PasskeyIntent; deviceId?: string }): Promise<{ ok: true } | { ok: false; reason: "no_prf" | "no_slot" }> {
  const opts = await api.post<{ challengeId: string; options: Record<string, unknown>; prfSalts: Record<string, string> }>("/api/beryva/keys/passkeys/options", {
    kind: "authenticate",
    intent: p.intent,
    deviceId: p.deviceId,
  });
  const { response, prf } = await getPasskey(opts.options, opts.prfSalts);
  try {
    const res = await api.post<{ slot: SealedSlot | null; lockProofPublicKey: string; credentialId: string }>("/api/beryva/keys/passkeys/authenticate", {
      challengeId: opts.challengeId,
      response,
    });
    if (p.intent === "unlock") return { ok: true };
    if (!res.slot) return { ok: false, reason: "no_slot" };
    if (!prf) return { ok: false, reason: "no_prf" };
    const opened = await keys.passkeyOpen(p.userId, prf, res.credentialId, res.slot, res.lockProofPublicKey);
    return opened.ok ? { ok: true } : { ok: false, reason: "no_prf" };
  } catch (err) {
    if (err instanceof ApiError && err.code === "no_slot") return { ok: false, reason: "no_slot" };
    throw err;
  } finally {
    prf?.fill(0);
  }
}

/** Adds a passkey (after setup or a fresh check). Seals a passkey slot when the device gives PRF output. */
export async function addPasskey(userId: string): Promise<{ canOpenWallet: boolean }> {
  const opts = await api.post<{ challengeId: string; options: Record<string, unknown>; prfSalt: string }>("/api/beryva/keys/passkeys/options", { kind: "register" });
  const { response, prf } = await createPasskey(opts.options, opts.prfSalt);
  const slot = prf ? (await keys.passkeySeal(userId, prf, String(response.id))).slot : null;
  await api.post("/api/beryva/keys/passkeys", { challengeId: opts.challengeId, response, slot });
  return { canOpenWallet: Boolean(slot) };
}

/** Setup step: a fresh device for this browser (staged until the wallet is created). */
export async function startSetupDevice(userId: string): Promise<string> {
  await keys.discardDevice(userId);
  const device = await keys.createDevice(userId);
  const ch = await challenge("device");
  const message = deviceMessage({ purpose: "device", userId, deviceId: device.deviceId, challengeId: ch.challengeId, challenge: ch.challenge, payload: device.signingPublicKey });
  const { signature } = await keys.deviceSign(userId, message, true);
  await api.post("/api/beryva/keys/devices", {
    mode: "setup",
    deviceId: device.deviceId,
    signingPublicKey: device.signingPublicKey,
    challengeId: ch.challengeId,
    deviceSignature: signature,
  });
  return device.deviceId;
}

/** Setup's last step: the server stores the public addresses and the lock-proof public key. */
export async function finishSetup(userId: string, deviceId: string): Promise<{ replaced: boolean }> {
  const wallet = await keys.publicWallet();
  const ch = await challenge("setup", deviceId);
  const a = wallet.addresses;
  const message = deviceMessage({
    purpose: "setup",
    userId,
    deviceId,
    challengeId: ch.challengeId,
    challenge: ch.challenge,
    payload: `${wallet.lockProofPublicKey}|${a.evm}|${a.sol}|${a.btc}`,
  });
  const { signature } = await keys.deviceSign(userId, message, true);
  const res = await api.post<{ replaced: boolean }>("/api/beryva/keys/setup", {
    deviceId,
    challengeId: ch.challengeId,
    lockProofPublicKey: wallet.lockProofPublicKey,
    lockProof: await signProof("setup", userId, ch),
    deviceSignature: signature,
    addresses: a,
    phraseChecked: true,
  });
  await keys.commitDevice(userId);
  return res;
}

/**
 * A new device joins an existing wallet, after the worker opened it with
 * a passkey or the phrase. The server checks the lock proof (the same
 * phrase as the account's wallet) before it accepts the device.
 */
export async function joinAsDevice(userId: string, method: "passkey" | "phrase", addresses?: WalletAddresses): Promise<string> {
  const previous = await keys.deviceInfo(userId);
  await keys.discardDevice(userId);
  const device = await keys.createDevice(userId);
  const ch = await challenge("device");
  const message = deviceMessage({ purpose: "device", userId, deviceId: device.deviceId, challengeId: ch.challengeId, challenge: ch.challenge, payload: device.signingPublicKey });
  const { signature } = await keys.deviceSign(userId, message, true);
  await api.post("/api/beryva/keys/devices", {
    mode: "add",
    deviceId: device.deviceId,
    signingPublicKey: device.signingPublicKey,
    challengeId: ch.challengeId,
    deviceSignature: signature,
    lockProof: await signProof("add_device", userId, ch),
    method,
    ...(addresses ? { addresses } : {}),
    ...(previous ? { replacesDeviceId: previous.deviceId } : {}),
  });
  await keys.commitDevice(userId);
  return device.deviceId;
}

export const lockNow = () => api.post("/api/beryva/keys/lock");
