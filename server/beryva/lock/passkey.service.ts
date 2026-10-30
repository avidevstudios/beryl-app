import { randomBytes } from "node:crypto";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { BeryvaDevice } from "@/models/beryva/BeryvaDevice";
import { BeryvaPasskey } from "@/models/beryva/BeryvaPasskey";
import { passkeySite } from "@/server/beryva/config";
import { recordSecurityEvent } from "@/server/beryva/lock/alerts";
import { encryptOprfKey, randomChallenge } from "@/server/beryva/lock/crypto";
import {
  checkGrant,
  consumeChallenge,
  consumeElevation,
  createChallenge,
  createGrant,
  fail,
  getWallet,
  grantElevation,
  hasElevation,
  isDeviceId,
  limited,
  oid,
  type KeyActor,
  type LockFailure,
} from "@/server/beryva/lock/lock.service";
import { newOprfKey } from "@/lib/beryva/oprf";
import { toB64u, wipe } from "@/lib/beryva/keys/bytes";
import { sendPasskeyChallenge } from "@/lib/beryva/lock-proof";
import { MAX_PASSKEYS } from "@/lib/beryva/limits";

/**
 * Phase I-4: passkeys for the Beryva lock (docs/beryva-key-design.md 4.1,
 * 4.2). WebAuthn checks by @simplewebauthn/server, with user verification
 * (Face ID, fingerprint or the device's screen lock) always required. The
 * relying party and origin come from passkeySite() (BERYVA_RP_ID,
 * BERYVA_ORIGIN), never from the request.
 *
 * The PRF output never reaches the server: the browser strips it from
 * what it sends, and only uses it to open or seal the passkey slot.
 */

/** Phase I-5: "send" confirms one transaction (the challenge covers its hash). */
export type PasskeyIntent = "unlock" | "show_phrase" | "change_pin" | "add_device" | "add_passkey" | "send";
export const PASSKEY_INTENTS: PasskeyIntent[] = ["unlock", "show_phrase", "change_pin", "add_device", "add_passkey", "send"];

export interface SealedSlotView {
  v: 1;
  iv: string;
  ct: string;
}

function validSlot(slot: unknown): slot is SealedSlotView {
  if (!slot || typeof slot !== "object") return false;
  const s = slot as Record<string, unknown>;
  return s.v === 1 && typeof s.iv === "string" && /^[A-Za-z0-9_-]{16}$/.test(s.iv) && typeof s.ct === "string" && /^[A-Za-z0-9_-]{40,64}$/.test(s.ct);
}

export interface PasskeyListItem {
  passkeyId: string;
  label: string;
  /** It can open the wallet on its own (PRF), not just unlock the Wallet area. */
  canOpenWallet: boolean;
  addedAt: string;
  lastUsedAt: string | null;
}

export async function listPasskeys(userId: string): Promise<PasskeyListItem[]> {
  await connectToDatabase();
  const rows = await BeryvaPasskey.find({ userId: oid(userId) }).sort({ createdAt: 1 }).lean();
  return rows.map((p) => ({
    passkeyId: p._id.toString(),
    label: p.label,
    canOpenWallet: Boolean(p.slot),
    addedAt: p.createdAt.toISOString(),
    lastUsedAt: p.lastUsedAt ? p.lastUsedAt.toISOString() : null,
  }));
}

/** Options for navigator.credentials.create(), after a fresh lock check (or right after setup). */
export async function passkeyRegistrationOptions(
  actor: KeyActor
): Promise<{ ok: true; challengeId: string; options: PublicKeyCredentialCreationOptionsJSON; prfSalt: string } | LockFailure> {
  const denied = await limited("passkey", actor.userId);
  if (denied) return denied;
  const wallet = await getWallet(actor.userId);
  if (!wallet) return fail("no_wallet");
  if (!(await hasElevation(actor, "add_passkey"))) return fail("elevation_required");
  const existing = await BeryvaPasskey.find({ userId: oid(actor.userId) }).lean();
  if (existing.length >= MAX_PASSKEYS) return fail("passkey_limit");
  const user = await User.findById(actor.userId).select("email name username").lean();
  const site = passkeySite();
  const options = await generateRegistrationOptions({
    rpName: site.rpName,
    rpID: site.rpId,
    userName: user?.email || user?.username || actor.userId,
    userDisplayName: user?.name ? `${user.name} (BitKorra)` : "BitKorra",
    userID: new TextEncoder().encode(`beryva:${actor.userId}`),
    attestationType: "none",
    timeout: 120_000,
    excludeCredentials: existing.map((p) => ({ id: p.credentialId, transports: p.transports })),
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
    // EdDSA, ES256 and RS256: what platform authenticators support. Version 14 would
    // otherwise offer ML-DSA-44 first, whose keys and signatures are many times larger
    // and not yet part of the security review.
    supportedAlgorithmIDs: [-8, -7, -257],
  });
  const prfSalt = toB64u(new Uint8Array(randomBytes(32)));
  const ch = await createChallenge(actor, "passkey_register", { value: options.challenge, data: { prfSalt } });
  return { ok: true, challengeId: ch.challengeId, options, prfSalt };
}

export async function registerPasskey(
  actor: KeyActor,
  input: { challengeId: string; response: RegistrationResponseJSON; slot: unknown; label?: string }
): Promise<{ ok: true; passkey: PasskeyListItem } | LockFailure> {
  const denied = await limited("passkey", actor.userId);
  if (denied) return denied;
  const wallet = await getWallet(actor.userId);
  if (!wallet) return fail("no_wallet");
  if (input.slot !== null && !validSlot(input.slot)) return fail("bad_input");
  const ch = await consumeChallenge(actor, input.challengeId, "passkey_register");
  if (!ch) return fail("challenge_invalid");
  if (!(await consumeElevation(actor, "add_passkey"))) return fail("elevation_required");
  const site = passkeySite();
  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response: { ...input.response, clientExtensionResults: {} },
      expectedChallenge: ch.value,
      expectedOrigin: site.origin,
      expectedRPID: site.rpId,
      requireUserVerification: true,
    });
  } catch {
    return fail("passkey_failed");
  }
  if (!verification.verified || !verification.registrationInfo) return fail("passkey_failed");
  const { credential } = verification.registrationInfo;
  const label = (input.label?.trim() || actor.context.device || "Passkey").slice(0, 120);
  let row;
  try {
    row = await BeryvaPasskey.create({
      userId: oid(actor.userId),
      credentialId: credential.id,
      publicKey: toB64u(credential.publicKey),
      counter: credential.counter,
      transports: credential.transports ?? [],
      prfSalt: String((ch.data as { prfSalt?: string } | null)?.prfSalt ?? ""),
      slot: input.slot as SealedSlotView | null,
      lockProofPublicKey: wallet.lockProofPublicKey,
      label,
    });
  } catch (err) {
    if ((err as { code?: number }).code === 11000) return fail("bad_input");
    throw err;
  }
  await recordSecurityEvent({ userId: actor.userId, action: "passkey_added", context: actor.context, detail: row.slot ? "prf" : "no prf", alert: "passkey_added" });
  return {
    ok: true,
    passkey: { passkeyId: row._id.toString(), label: row.label, canOpenWallet: Boolean(row.slot), addedAt: row.createdAt.toISOString(), lastUsedAt: null },
  };
}

/** Options for navigator.credentials.get(), with each passkey's PRF salt. */
export async function passkeyAuthenticationOptions(
  actor: KeyActor,
  input: { intent: PasskeyIntent; deviceId?: string; sendId?: string }
): Promise<{ ok: true; challengeId: string; options: PublicKeyCredentialRequestOptionsJSON; prfSalts: Record<string, string> } | LockFailure> {
  const denied = await limited("passkey", actor.userId);
  if (denied) return denied;
  if (!PASSKEY_INTENTS.includes(input.intent)) return fail("bad_input");
  if (input.intent === "change_pin" && !isDeviceId(input.deviceId)) return fail("bad_input");
  const wallet = await getWallet(actor.userId);
  if (!wallet) return fail("no_wallet");
  const passkeys = await BeryvaPasskey.find({ userId: oid(actor.userId), lockProofPublicKey: wallet.lockProofPublicKey }).lean();
  if (passkeys.length === 0) return fail("no_passkey");
  // Phase I-5: a passkey prompt for a send signs a challenge made from that send's transaction hash.
  let sendData: { sendId: string; intentHash: string; nonce: string } | null = null;
  if (input.intent === "send") {
    if (input.deviceId !== undefined && !isDeviceId(input.deviceId)) return fail("bad_input");
    const { approvableIntent } = await import("@/server/beryva/send/send.service");
    const found = await approvableIntent(actor.userId, input.sendId);
    if (!found) return fail("send_unknown");
    sendData = { sendId: found.sendId.toString(), intentHash: found.intentHash, nonce: randomChallenge() };
  }
  const site = passkeySite();
  const options = await generateAuthenticationOptions({
    rpID: site.rpId,
    allowCredentials: passkeys.map((p) => ({ id: p.credentialId, transports: p.transports as never })),
    userVerification: "required",
    timeout: 120_000,
    ...(sendData ? { challenge: sendPasskeyChallenge(sendData.nonce, sendData.intentHash) } : {}),
  });
  const ch = await createChallenge(actor, `passkey_auth:${input.intent}`, { value: options.challenge, deviceId: input.deviceId ?? null, data: sendData ?? undefined });
  return { ok: true, challengeId: ch.challengeId, options, prfSalts: Object.fromEntries(passkeys.map((p) => [p.credentialId, p.prfSalt])) };
}

export type PasskeyAuthResult =
  | { ok: true; intent: PasskeyIntent; slot: SealedSlotView | null; lockProofPublicKey: string; credentialId: string; unlock: Awaited<ReturnType<typeof checkGrant>> }
  | LockFailure;

/**
 * A passkey sign-in. "unlock" opens the Wallet area. The other intents
 * need the wallet itself, so they need a passkey that can open it (PRF);
 * the server returns that passkey's slot, which only the passkey's PRF
 * output can open, in this browser.
 */
/**
 * Phase I-5: checks a passkey sign-in against a challenge of the given
 * purpose (used once), with user verification. Shared by
 * authenticatePasskey and the passkey gate.
 */
export async function verifyPasskeyAssertion(
  actor: KeyActor,
  input: { challengeId: string; response: AuthenticationResponseJSON },
  purpose: RegExp
): Promise<{ ok: true; ch: Awaited<ReturnType<typeof consumeChallenge>> & object; passkey: InstanceType<typeof BeryvaPasskey>; wallet: NonNullable<Awaited<ReturnType<typeof getWallet>>> } | LockFailure> {
  const ch = await consumeChallenge(actor, input.challengeId, purpose);
  if (!ch) return fail("challenge_invalid");
  const wallet = await getWallet(actor.userId);
  if (!wallet) return fail("no_wallet");
  const passkey = await BeryvaPasskey.findOne({ userId: oid(actor.userId), credentialId: String(input.response?.id ?? "") });
  if (!passkey || passkey.lockProofPublicKey !== wallet.lockProofPublicKey) return fail("passkey_unknown");
  const site = passkeySite();
  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response: { ...input.response, clientExtensionResults: {} },
      expectedChallenge: ch.value,
      expectedOrigin: site.origin,
      expectedRPID: site.rpId,
      credential: {
        id: passkey.credentialId,
        publicKey: Uint8Array.from(Buffer.from(passkey.publicKey, "base64url")),
        counter: passkey.counter,
        transports: passkey.transports as never,
      },
      requireUserVerification: true,
    });
  } catch {
    return fail("passkey_failed");
  }
  if (!verification.verified) return fail("passkey_failed");
  await BeryvaPasskey.updateOne({ _id: passkey._id }, { $set: { counter: verification.authenticationInfo.newCounter, lastUsedAt: new Date() } });
  return { ok: true, ch, passkey, wallet };
}

export async function authenticatePasskey(actor: KeyActor, input: { challengeId: string; response: AuthenticationResponseJSON }): Promise<PasskeyAuthResult> {
  const denied = await limited("passkey", actor.userId);
  if (denied) return denied;
  const checked = await verifyPasskeyAssertion(actor, input, /^passkey_auth:/);
  if (!checked.ok) return checked;
  const { ch, passkey, wallet } = checked;
  const intent = ch.purpose.slice("passkey_auth:".length) as PasskeyIntent;

  // Everything but "unlock" needs the wallet itself (adding a passkey seals a new slot from it).
  const needsSlot = intent !== "unlock";
  if (needsSlot && !passkey.slot) return fail("no_slot");

  if (intent === "change_pin") {
    const device = await BeryvaDevice.findOne({ deviceId: ch.deviceId, userId: oid(actor.userId), status: "active", lockProofPublicKey: wallet.lockProofPublicKey });
    if (!device) return fail("device_unknown");
    const next = newOprfKey();
    await BeryvaDevice.updateOne({ _id: device._id }, { $set: { pendingOprfKey: encryptOprfKey(next, actor.userId, device.deviceId), sessionId: oid(actor.sessionId) } });
    wipe(next);
  }
  if (intent === "unlock") {
    await recordSecurityEvent({ userId: actor.userId, action: "unlock", context: actor.context, detail: "passkey" });
  } else if (intent === "show_phrase") {
    await recordSecurityEvent({ userId: actor.userId, action: "show_phrase", context: actor.context, detail: "passkey", alert: "phrase_shown" });
  } else if (intent === "add_passkey") {
    await grantElevation(actor, "add_passkey");
  } else if (intent === "send") {
    // Phase I-5: the passkey signed this send's transaction hash; the approval is for exactly that.
    const data = ch.data as { sendId?: string; intentHash?: string } | null;
    if (!data?.sendId || !data.intentHash) return fail("challenge_invalid");
    const { createApproval } = await import("@/server/beryva/send/send.service");
    await createApproval(actor, { sendId: oid(data.sendId), intentHash: data.intentHash, method: "passkey" });
  }
  // A new device gets its grant when it registers (it still has to prove the slot opened).
  if (intent !== "add_device") await createGrant(actor, "passkey");
  return {
    ok: true,
    intent,
    slot: needsSlot ? (passkey.slot as SealedSlotView) : null,
    lockProofPublicKey: wallet.lockProofPublicKey,
    credentialId: passkey.credentialId,
    unlock: await checkGrant(actor.userId, actor.sessionId, { touch: false }),
  };
}

export async function removePasskey(actor: KeyActor, passkeyId: string): Promise<{ ok: true } | LockFailure> {
  const denied = await limited("manage", actor.userId);
  if (denied) return denied;
  if (!(await checkGrant(actor.userId, actor.sessionId))) return fail("locked");
  if (!/^[0-9a-f]{24}$/.test(passkeyId)) return fail("passkey_unknown");
  const res = await BeryvaPasskey.deleteOne({ _id: oid(passkeyId), userId: oid(actor.userId) });
  if (res.deletedCount === 0) return fail("passkey_unknown");
  await recordSecurityEvent({ userId: actor.userId, action: "passkey_removed", context: actor.context, alert: "passkey_removed" });
  return { ok: true };
}
