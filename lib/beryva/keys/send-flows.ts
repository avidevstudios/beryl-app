"use client";

import { api, ApiError } from "@/lib/api-client";
import { keys } from "@/lib/beryva/keys/key-client";
import { getPasskey } from "@/lib/beryva/keys/webauthn";
import { deviceMessage, lockProofMessage, sendProofMessage } from "@/lib/beryva/lock-proof";
import type { SealedSlot } from "@/lib/beryva/keys/slots";
import type { SignRequest } from "@/lib/beryva/keys/sign";
import type { DeviceStatusView } from "@/types/beryva";

/**
 * Phase I-5: confirming one send with the Beryva lock, on the confirm key
 * page (docs/beryva-key-design.md 6.3). Every way of confirming leaves an
 * approval on the server for exactly this transaction's hash, and leaves
 * the opened wallet in the key worker for the one signature that follows:
 *
 * - PIN: the PIN steps of I-4 with intent "send"; the lock proof covers
 *   the transaction hash.
 * - Passkey with PRF: the passkey's challenge is made from the transaction
 *   hash; its PRF output opens the passkey slot.
 * - Passkey without PRF: the same passkey prompt, then the device's gate
 *   slot opens with the server's gate answer (only after that passkey).
 */
type Challenge = { challengeId: string; challenge: string };
const challenge = (purpose: "pin" | "gate" | "btc_change", deviceId?: string) => api.post<Challenge>("/api/beryva/keys/challenge", { purpose, deviceId });

export type ConfirmResult = { ok: true } | { ok: false; wrongPin: true; device: DeviceStatusView } | { ok: false; reason: "no_prf" | "no_gate" };

export async function confirmSendWithPin(p: { userId: string; deviceId: string; pin: string; sendId: string; intentHash: string }): Promise<ConfirmResult> {
  const ch = await challenge("pin", p.deviceId);
  const { blinded } = await keys.pinBlind(p.userId, p.pin);
  const message = deviceMessage({ purpose: "pin", userId: p.userId, deviceId: p.deviceId, challengeId: ch.challengeId, challenge: ch.challenge, payload: `send|${blinded}` });
  const { signature } = await keys.deviceSign(p.userId, message);
  const ev = await api.post<{ evaluated: string; proofChallengeId: string; proofChallenge: string }>("/api/beryva/keys/pin", {
    deviceId: p.deviceId,
    challengeId: ch.challengeId,
    blinded,
    intent: "send",
    signature,
    sendId: p.sendId,
  });
  const opened = await keys.pinOpen(p.userId, ev.evaluated);
  if (!opened.ok) {
    const res = await api.post<{ device: DeviceStatusView }>("/api/beryva/keys/pin/failed", { deviceId: p.deviceId, proofChallengeId: ev.proofChallengeId });
    return { ok: false, wrongPin: true, device: res.device };
  }
  const proof = await keys.signProof(sendProofMessage({ userId: p.userId, challengeId: ev.proofChallengeId, challenge: ev.proofChallenge, intentHash: p.intentHash }));
  await api.post("/api/beryva/keys/proof", { challengeId: ev.proofChallengeId, signature: proof.signature });
  return { ok: true };
}

export async function confirmSendWithPasskey(p: { userId: string; sendId: string; intentHash: string; deviceId: string | null; hasGateSlot: boolean }): Promise<ConfirmResult> {
  const opts = await api.post<{ challengeId: string; options: Record<string, unknown>; prfSalts: Record<string, string> }>("/api/beryva/keys/passkeys/options", {
    kind: "authenticate",
    intent: "send",
    sendId: p.sendId,
    ...(p.deviceId ? { deviceId: p.deviceId } : {}),
  });
  const { response, prf } = await getPasskey(opts.options, opts.prfSalts);
  try {
    if (prf) {
      const res = await api.post<{ slot: SealedSlot | null; lockProofPublicKey: string; credentialId: string }>("/api/beryva/keys/passkeys/authenticate", {
        challengeId: opts.challengeId,
        response,
      });
      if (!res.slot) return { ok: false, reason: "no_prf" };
      const opened = await keys.passkeyOpen(p.userId, prf, res.credentialId, res.slot, res.lockProofPublicKey);
      return opened.ok ? { ok: true } : { ok: false, reason: "no_prf" };
    }
    // No PRF from this passkey: the device's gate slot, if it has one.
    if (!p.hasGateSlot || !p.deviceId) return { ok: false, reason: "no_gate" };
    const { blinded } = await keys.gateBlind(p.userId);
    const message = deviceMessage({
      purpose: "gate",
      userId: p.userId,
      deviceId: p.deviceId,
      challengeId: opts.challengeId,
      challenge: opts.options.challenge as string,
      payload: `open|${blinded}|${p.intentHash}`,
    });
    const { signature } = await keys.deviceSign(p.userId, message);
    const res = await api.post<{ evaluated: string }>("/api/beryva/keys/gate", {
      mode: "open",
      deviceId: p.deviceId,
      challengeId: opts.challengeId,
      blinded,
      deviceSignature: signature,
      response,
    });
    const opened = await keys.gateOpen(p.userId, res.evaluated);
    return opened.ok ? { ok: true } : { ok: false, reason: "no_gate" };
  } catch (err) {
    if (err instanceof ApiError && err.code === "no_slot") return { ok: false, reason: p.hasGateSlot ? "no_gate" : "no_prf" };
    throw err;
  } finally {
    prf?.fill(0);
  }
}

/** Signs in the key worker (which then forgets the wallet) and hands the signed transaction to the server. */
export async function signAndSubmit<T>(sendId: string, req: SignRequest): Promise<T> {
  try {
    const { signed } = await keys.signTx(req);
    return await api.post<T>(`/api/beryva/sends/${sendId}/submit`, { signed });
  } finally {
    await keys.wipe().catch(() => undefined);
  }
}

/**
 * Seals this device's passkey gate while the wallet is open in the worker
 * (right after a PIN or passkey check): a passkey without PRF can then
 * confirm sends here.
 */
export async function enablePasskeyGate(userId: string, deviceId: string): Promise<void> {
  const ch = await challenge("gate", deviceId);
  const { blinded } = await keys.gateBlind(userId);
  const { signature } = await keys.deviceSign(userId, deviceMessage({ purpose: "gate", userId, deviceId, challengeId: ch.challengeId, challenge: ch.challenge, payload: `seal|${blinded}` }));
  const proof = await keys.signProof(lockProofMessage({ purpose: "gate_seal", userId, challengeId: ch.challengeId, challenge: ch.challenge }));
  const res = await api.post<{ evaluated: string }>("/api/beryva/keys/gate", {
    mode: "seal",
    deviceId,
    challengeId: ch.challengeId,
    blinded,
    deviceSignature: signature,
    lockProof: proof.signature,
  });
  await keys.gateSeal(userId, res.evaluated);
}

/** Registers the Bitcoin change address while the wallet is open in the worker. Quietly does nothing on failure. */
export async function registerBtcChange(userId: string): Promise<void> {
  try {
    const { address } = await keys.btcChange();
    const ch = await challenge("btc_change");
    const proof = await keys.signProof(lockProofMessage({ purpose: "btc_change", userId, challengeId: ch.challengeId, challenge: `${ch.challenge}|${address}` }));
    await api.post("/api/beryva/keys/btc-change", { challengeId: ch.challengeId, lockProof: proof.signature, address });
  } catch {
    // Change then goes back to receive address 0 until the next time.
  }
}
