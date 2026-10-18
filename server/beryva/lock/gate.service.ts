import { connectToDatabase } from "@/lib/mongodb";
import { BeryvaDevice } from "@/models/beryva/BeryvaDevice";
import { BeryvaWallet } from "@/models/beryva/BeryvaWallet";
import { recordSecurityEvent } from "@/server/beryva/lock/alerts";
import { decryptOprfKey, encryptOprfKey, verifyDeviceSignature } from "@/server/beryva/lock/crypto";
import { consumeChallenge, fail, getWallet, isDeviceId, oid, type KeyActor, type LockFailure } from "@/server/beryva/lock/lock.service";
import { verifyPasskeyAssertion } from "@/server/beryva/lock/passkey.service";
import { sendLimited } from "@/server/beryva/send/rate";
import { deviceMessage, lockProofMessage, verifyLockProof } from "@/lib/beryva/lock-proof";
import { newOprfKey, oprfEvaluate } from "@/lib/beryva/oprf";
import { fromB64u, toB64u, wipe } from "@/lib/beryva/keys/bytes";
import { ADDRESS_PATTERNS } from "@/lib/beryva/networks";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";

/**
 * Phase I-5: the passkey gate (docs/beryva-key-design.md 4.2), for a
 * device whose passkey gives no PRF secret. The device keeps a second
 * slot ("gate slot"), sealed under HKDF(HMAC(D, OPRF(k_gate, input))).
 * The server holds k_gate for that device and evaluates it only:
 *
 * - once, to seal: with a lock proof (the browser has the wallet open,
 *   after a PIN or passkey check) and the device's signature;
 * - to open: after a valid passkey signature over a send's challenge
 *   (which covers that transaction's hash), never after a PIN guess.
 *
 * So the gate needs this device (D), a passkey of this wallet (with the
 * person's face, finger or screen lock) and the server. A stolen session
 * has none of the first two. Revoking the device deletes k_gate.
 */
function blindedBytes(text: string): Uint8Array | null {
  try {
    const b = fromB64u(text);
    return b.length === 32 ? b : null;
  } catch {
    return null;
  }
}

export async function sealGate(
  actor: KeyActor,
  input: { deviceId: string; challengeId: string; blinded: string; deviceSignature: string; lockProof: string }
): Promise<{ ok: true; evaluated: string } | LockFailure> {
  const denied = await sendLimited("gate", actor.userId);
  if (denied) return denied;
  const blinded = blindedBytes(input.blinded);
  if (!blinded || !isDeviceId(input.deviceId)) return fail("bad_input");
  const ch = await consumeChallenge(actor, input.challengeId, "gate", input.deviceId);
  if (!ch) return fail("challenge_invalid");
  const wallet = await getWallet(actor.userId);
  if (!wallet) return fail("no_wallet");
  const device = await BeryvaDevice.findOne({ deviceId: input.deviceId, userId: oid(actor.userId), status: "active", lockProofPublicKey: wallet.lockProofPublicKey });
  if (!device) return fail("device_unknown");
  const signed = deviceMessage({ purpose: "gate", userId: actor.userId, deviceId: input.deviceId, challengeId: input.challengeId, challenge: ch.value, payload: `seal|${input.blinded}` });
  if (!(await verifyDeviceSignature(device.signingPublicKey, signed, input.deviceSignature))) return fail("bad_device_signature");
  const proof = lockProofMessage({ purpose: "gate_seal", userId: actor.userId, challengeId: input.challengeId, challenge: ch.value });
  if (!verifyLockProof(wallet.lockProofPublicKey, proof, input.lockProof)) return fail("bad_proof");

  const key = newOprfKey();
  try {
    const evaluated = oprfEvaluate(key, blinded);
    await BeryvaDevice.updateOne({ _id: device._id }, { $set: { gateOprfKey: encryptOprfKey(key, actor.userId, `${device.deviceId}:gate`), gateSetAt: new Date() } });
    await recordSecurityEvent({ userId: actor.userId, action: "gate_enabled", context: actor.context, deviceId: device.deviceId, alert: "send_gate_enabled" });
    return { ok: true, evaluated: toB64u(evaluated) };
  } catch {
    return fail("bad_input");
  } finally {
    wipe(key);
  }
}

export async function openGate(
  actor: KeyActor,
  input: { challengeId: string; response: AuthenticationResponseJSON; deviceId: string; blinded: string; deviceSignature: string }
): Promise<{ ok: true; evaluated: string } | LockFailure> {
  const denied = await sendLimited("gate", actor.userId);
  if (denied) return denied;
  const blinded = blindedBytes(input.blinded);
  if (!blinded || !isDeviceId(input.deviceId)) return fail("bad_input");
  const checked = await verifyPasskeyAssertion(actor, input, /^passkey_auth:send$/);
  if (!checked.ok) return checked;
  const { ch, wallet } = checked;
  const data = ch.data as { sendId?: string; intentHash?: string } | null;
  if (!data?.sendId || !data.intentHash || ch.deviceId !== input.deviceId) return fail("challenge_invalid");
  const device = await BeryvaDevice.findOne({ deviceId: input.deviceId, userId: oid(actor.userId), status: "active", lockProofPublicKey: wallet.lockProofPublicKey });
  if (!device) return fail("device_unknown");
  if (!device.gateOprfKey) return fail("gate_not_set");
  const signed = deviceMessage({
    purpose: "gate",
    userId: actor.userId,
    deviceId: input.deviceId,
    challengeId: input.challengeId,
    challenge: ch.value,
    payload: `open|${input.blinded}|${data.intentHash}`,
  });
  if (!(await verifyDeviceSignature(device.signingPublicKey, signed, input.deviceSignature))) return fail("bad_device_signature");

  const { createApproval } = await import("@/server/beryva/send/send.service");
  await createApproval(actor, { sendId: oid(data.sendId), intentHash: data.intentHash, method: "gate", deviceId: device.deviceId });
  const key = decryptOprfKey(device.gateOprfKey, actor.userId, `${device.deviceId}:gate`);
  try {
    return { ok: true, evaluated: toB64u(oprfEvaluate(key, blinded)) };
  } catch {
    return fail("bad_input");
  } finally {
    wipe(key);
  }
}

/**
 * The Bitcoin change address (m/84'/1'/0'/1/0), sent by a browser that
 * has the wallet open, with a lock proof that covers the address. Set
 * once; the same address again is fine.
 */
export async function registerBtcChange(actor: KeyActor, input: { challengeId: string; lockProof: string; address: string }): Promise<{ ok: true } | LockFailure> {
  const denied = await sendLimited("btcChange", actor.userId);
  if (denied) return denied;
  if (!ADDRESS_PATTERNS.btc.test(input.address)) return fail("bad_input");
  const ch = await consumeChallenge(actor, input.challengeId, "btc_change");
  if (!ch) return fail("challenge_invalid");
  await connectToDatabase();
  const wallet = await getWallet(actor.userId);
  if (!wallet) return fail("no_wallet");
  const message = lockProofMessage({ purpose: "btc_change", userId: actor.userId, challengeId: input.challengeId, challenge: `${ch.value}|${input.address}` });
  if (!verifyLockProof(wallet.lockProofPublicKey, message, input.lockProof)) return fail("bad_proof");
  if (wallet.btcChange === input.address) return { ok: true };
  if (input.address === wallet.addresses.btc) return fail("bad_input");
  const res = await BeryvaWallet.updateOne({ _id: wallet._id, $or: [{ btcChange: null }, { btcChange: { $exists: false } }] }, { $set: { btcChange: input.address } });
  if (res.modifiedCount === 0) return fail("bad_input");
  await recordSecurityEvent({ userId: actor.userId, action: "btc_change_registered", context: actor.context, detail: input.address.slice(0, 120) });
  return { ok: true };
}
