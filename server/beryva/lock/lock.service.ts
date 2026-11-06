import { Types } from "mongoose";
import { isDemoVisitor } from "@/server/demo/realm";
import { connectToDatabase } from "@/lib/mongodb";
import { rateLimiter } from "@/server/lib/rate-limit";
import { BeryvaWallet, type IBeryvaWallet } from "@/models/beryva/BeryvaWallet";
import { BeryvaDevice, type IBeryvaDevice } from "@/models/beryva/BeryvaDevice";
import { BeryvaPasskey } from "@/models/beryva/BeryvaPasskey";
import { BeryvaUnlock } from "@/models/beryva/BeryvaUnlock";
import { BeryvaChallenge, type IBeryvaChallenge } from "@/models/beryva/BeryvaChallenge";
import { hasOpenedBeryva } from "@/server/beryva/account.service";
import { recordSecurityEvent } from "@/server/beryva/lock/alerts";
import { decryptOprfKey, encryptOprfKey, isDevicePublicKey, randomChallenge, verifyDeviceSignature } from "@/server/beryva/lock/crypto";
import { deviceMessage, lockProofMessage, sendProofMessage, verifyLockProof, type ProofPurpose } from "@/lib/beryva/lock-proof";
import { newOprfKey, oprfEvaluate } from "@/lib/beryva/oprf";
import { fromB64u, toB64u, wipe } from "@/lib/beryva/keys/bytes";
import { ADDRESS_PATTERNS, type WalletAddresses } from "@/lib/beryva/networks";
import { BERYVA_RATE_LIMITS, ELEVATION_TTL_SECONDS, KEY_CHALLENGE_TTL_SECONDS, LOCK_TIMINGS, PIN_LIMITS, START_OVER_WAIT_HOURS } from "@/lib/beryva/limits";
import type { BeryvaRequestContext } from "@/server/beryva/request-context";

/**
 * Phase I-4: the Beryva lock on the server (docs/beryva-key-design.md).
 *
 * The server never sees the PIN, the phrase or any key that opens the
 * wallet. It:
 * - answers PIN attempts with each device's OPRF key, counting every answer
 *   as a failure until the browser proves (with the lock-proof key derived
 *   from the phrase) that it opened the wallet, and deleting that key after
 *   10 failures;
 * - issues single-use challenges, bound to the user, the Beryl session and
 *   (where it matters) the device;
 * - keeps unlock grants: the Wallet area's data is only served to a
 *   session that passed the lock in the last 5 minutes (30 at most).
 */

export interface KeyActor {
  userId: string;
  sessionId: string;
  context: BeryvaRequestContext;
}

export type LockReason =
  | "rate_limited"
  | "not_opened"
  | "no_wallet"
  | "wallet_exists"
  | "locked"
  | "challenge_invalid"
  | "bad_device_signature"
  | "device_unknown"
  | "device_revoked"
  | "pin_not_set"
  | "pin_disabled"
  | "pin_locked"
  | "bad_input"
  | "bad_proof"
  | "phrase_mismatch"
  | "no_slot"
  | "no_passkey"
  | "passkey_failed"
  | "passkey_unknown"
  | "passkey_limit"
  | "elevation_required"
  | "start_over_pending"
  | "no_start_over"
  | "code_invalid"
  | "code_expired"
  | "server_misconfigured"
  // Phase I-5
  | "send_unknown"
  | "gate_not_set";

export type LockFailure = { ok: false; reason: LockReason; resetAt?: Date; lockedUntil?: Date; attemptsLeft?: number };

export const fail = (reason: LockReason, extra: Omit<LockFailure, "ok" | "reason"> = {}): LockFailure => ({ ok: false, reason, ...extra });

export const oid = (id: string | Types.ObjectId) => (typeof id === "string" ? new Types.ObjectId(id) : id);

export async function limited(key: keyof typeof BERYVA_RATE_LIMITS, userId: string): Promise<LockFailure | null> {
  const { limit, windowSeconds } = BERYVA_RATE_LIMITS[key];
  const result = await rateLimiter.consume(`beryva-${key}:${userId}`, limit, windowSeconds);
  return result.allowed ? null : fail("rate_limited", { resetAt: result.resetAt });
}

// ---------------------------------------------------------------------------
// Challenges and elevations

export async function createChallenge(
  actor: KeyActor,
  purpose: string,
  opts: { deviceId?: string | null; data?: Record<string, unknown>; value?: string; kind?: "challenge" | "elevation"; ttlSeconds?: number } = {}
): Promise<{ challengeId: string; challenge: string; expiresAt: Date }> {
  await connectToDatabase();
  const value = opts.value ?? randomChallenge();
  const expiresAt = new Date(Date.now() + (opts.ttlSeconds ?? KEY_CHALLENGE_TTL_SECONDS) * 1000);
  const row = await BeryvaChallenge.create({
    userId: oid(actor.userId),
    sessionId: oid(actor.sessionId),
    kind: opts.kind ?? "challenge",
    purpose,
    value,
    deviceId: opts.deviceId ?? null,
    data: opts.data ?? null,
    expiresAt,
  });
  return { challengeId: row._id.toString(), challenge: value, expiresAt };
}

/** Takes a challenge in one atomic update: right user, session, purpose (and device), unused, unexpired. */
export async function consumeChallenge(
  actor: KeyActor,
  challengeId: string,
  purpose: string | RegExp,
  deviceId?: string | null
): Promise<IBeryvaChallenge | null> {
  if (!Types.ObjectId.isValid(challengeId)) return null;
  await connectToDatabase();
  return BeryvaChallenge.findOneAndUpdate(
    {
      _id: oid(challengeId),
      userId: oid(actor.userId),
      sessionId: oid(actor.sessionId),
      kind: "challenge",
      purpose,
      usedAt: null,
      expiresAt: { $gt: new Date() },
      ...(deviceId !== undefined ? { deviceId } : {}),
    },
    { $set: { usedAt: new Date() } },
    { new: true }
  );
}

export async function grantElevation(actor: KeyActor, purpose: "add_passkey") {
  await createChallenge(actor, purpose, { kind: "elevation", ttlSeconds: ELEVATION_TTL_SECONDS });
}

export async function hasElevation(actor: KeyActor, purpose: "add_passkey"): Promise<boolean> {
  await connectToDatabase();
  return Boolean(
    await BeryvaChallenge.exists({ userId: oid(actor.userId), sessionId: oid(actor.sessionId), kind: "elevation", purpose, usedAt: null, expiresAt: { $gt: new Date() } })
  );
}

export async function consumeElevation(actor: KeyActor, purpose: "add_passkey"): Promise<boolean> {
  await connectToDatabase();
  const row = await BeryvaChallenge.findOneAndUpdate(
    { userId: oid(actor.userId), sessionId: oid(actor.sessionId), kind: "elevation", purpose, usedAt: null, expiresAt: { $gt: new Date() } },
    { $set: { usedAt: new Date() } },
    { sort: { createdAt: -1 } }
  );
  return Boolean(row);
}

// ---------------------------------------------------------------------------
// Unlock grants

export async function createGrant(actor: KeyActor, method: "pin" | "passkey" | "phrase" | "setup") {
  await connectToDatabase();
  const now = new Date();
  await BeryvaUnlock.updateOne(
    { sessionId: oid(actor.sessionId) },
    {
      $set: { userId: oid(actor.userId), method, lastActiveAt: now, expiresAt: new Date(now.getTime() + LOCK_TIMINGS.totalMinutes * 60_000) },
      $setOnInsert: { sessionId: oid(actor.sessionId) },
    },
    { upsert: true }
  );
}

export interface GrantView {
  /** When it ends at the latest (30 minutes after unlocking). */
  expiresAt: string;
  /** When it ends without activity (5 minutes after the last). */
  idleExpiresAt: string;
  /** Phase DEMO: a demo account's grant (no lock, no auto-lock; it ends with the account). */
  demo?: boolean;
}

/**
 * The session's unlock grant if it's still valid (touching it counts as
 * activity), or null. An idle or expired grant is deleted.
 */
export async function checkGrant(userId: string, sessionId: string, opts: { touch?: boolean } = {}): Promise<GrantView | null> {
  await connectToDatabase();
  if (!Types.ObjectId.isValid(sessionId)) return null;
  const grant = await BeryvaUnlock.findOne({ sessionId: oid(sessionId), userId: oid(userId) }).lean();
  if (!grant) return null;
  const now = Date.now();
  // Phase DEMO: a demo account has no lock (its pool wallet is held by the server); its grant lasts until the account expires.
  if (grant.method === "demo") {
    if (grant.expiresAt.getTime() <= now) return null;
    return { expiresAt: grant.expiresAt.toISOString(), idleExpiresAt: grant.expiresAt.toISOString(), demo: true };
  }
  const idleEnd = grant.lastActiveAt.getTime() + LOCK_TIMINGS.idleMinutes * 60_000;
  if (grant.expiresAt.getTime() <= now || idleEnd <= now) {
    await BeryvaUnlock.deleteOne({ _id: grant._id });
    return null;
  }
  let lastActive = grant.lastActiveAt.getTime();
  if (opts.touch !== false && now - lastActive > 15_000) {
    lastActive = now;
    await BeryvaUnlock.updateOne({ _id: grant._id }, { $set: { lastActiveAt: new Date(now) } });
  }
  const idleExpires = Math.min(lastActive + LOCK_TIMINGS.idleMinutes * 60_000, grant.expiresAt.getTime());
  return { expiresAt: grant.expiresAt.toISOString(), idleExpiresAt: new Date(idleExpires).toISOString() };
}

export async function lockSession(userId: string, sessionId: string): Promise<void> {
  await connectToDatabase();
  if (!Types.ObjectId.isValid(sessionId)) return;
  // Phase DEMO: "Lock" does nothing to a demo grant (there's no lock to open it again); signing out revokes the session itself.
  await BeryvaUnlock.deleteMany({ sessionId: oid(sessionId), userId: oid(userId), method: { $ne: "demo" } });
}

export async function getWallet(userId: string): Promise<IBeryvaWallet | null> {
  await connectToDatabase();
  return BeryvaWallet.findOne({ userId: oid(userId) });
}

/**
 * Money routes call this. With an in-app wallet, the session must be
 * unlocked; without one (only linked outside wallets, phase I-3) there's
 * no lock yet, so they work as before.
 */
export async function requireUnlockedIfWallet(userId: string, sessionId: string): Promise<boolean> {
  await connectToDatabase();
  if (!(await BeryvaWallet.exists({ userId: oid(userId) }))) return true;
  return Boolean(await checkGrant(userId, sessionId));
}

// ---------------------------------------------------------------------------
// Status

export interface DeviceStatusView {
  deviceId: string;
  label: string;
  status: "pending" | "active" | "revoked";
  pinSet: boolean;
  pinDisabled: boolean;
  /** Set while a wait is running after wrong PINs. */
  lockedUntil: string | null;
  attemptsLeft: number;
  /** This device's slot belongs to the account's current wallet. */
  current: boolean;
  /** Phase I-5: a passkey without PRF can confirm sends on this device (the passkey gate). */
  gateSet: boolean;
}

export interface KeyStatusView {
  opened: boolean;
  hasWallet: boolean;
  unlocked: boolean;
  unlock: GrantView | null;
  /** Only while unlocked. */
  addresses: WalletAddresses | null;
  createdAt: string | null;
  passkeyCount: number;
  /** The device this browser says it is (from its local store), if the server knows it. */
  device: DeviceStatusView | null;
  /** Phase I-5: the Bitcoin change address is registered (until then change goes to receive address 0). */
  btcChangeRegistered: boolean;
  startOver: { requestedAt: string; readyAt: string; ready: boolean } | null;
  /** Phase DEMO: a "Try the demo" account (its wallet, if any, is a pool wallet with no lock). */
  demo?: boolean;
}

function waitAfter(failures: number): number {
  if (failures >= PIN_LIMITS.secondWaitAfter) return PIN_LIMITS.secondWaitMinutes * 60_000;
  if (failures >= PIN_LIMITS.firstWaitAfter) return PIN_LIMITS.firstWaitMinutes * 60_000;
  return 0;
}

export function deviceStatus(device: IBeryvaDevice, wallet: IBeryvaWallet | null): DeviceStatusView {
  const wait = waitAfter(device.failedAttempts);
  const until = wait && device.lastAttemptAt ? device.lastAttemptAt.getTime() + wait : 0;
  return {
    deviceId: device.deviceId,
    label: device.label,
    status: device.status,
    pinSet: Boolean(device.pinSetAt),
    pinDisabled: Boolean(device.pinDisabledAt) || (device.status === "active" && !device.oprfKey),
    lockedUntil: until > Date.now() ? new Date(until).toISOString() : null,
    attemptsLeft: Math.max(0, PIN_LIMITS.wipeAfter - device.failedAttempts),
    current: Boolean(wallet && device.lockProofPublicKey === wallet.lockProofPublicKey),
    gateSet: Boolean(device.gateOprfKey),
  };
}

export async function getKeyStatus(actor: KeyActor, deviceId?: string | null): Promise<KeyStatusView> {
  await connectToDatabase();
  const [opened, wallet, demo] = await Promise.all([hasOpenedBeryva(actor.userId), getWallet(actor.userId), isDemoVisitor(actor.userId)]);
  const grant = wallet ? await checkGrant(actor.userId, actor.sessionId) : null;
  const device = deviceId ? await BeryvaDevice.findOne({ deviceId, userId: oid(actor.userId), status: { $ne: "revoked" } }) : null;
  const passkeyCount = wallet ? await BeryvaPasskey.countDocuments({ userId: oid(actor.userId) }) : 0;
  const so = wallet?.startOver;
  return {
    opened,
    hasWallet: Boolean(wallet),
    unlocked: Boolean(grant),
    unlock: grant,
    addresses: grant && wallet ? { evm: wallet.addresses.evm, sol: wallet.addresses.sol, btc: wallet.addresses.btc } : null,
    createdAt: wallet ? wallet.createdAt.toISOString() : null,
    passkeyCount,
    device: device ? deviceStatus(device, wallet) : null,
    btcChangeRegistered: Boolean(wallet?.btcChange),
    startOver: so ? { requestedAt: so.requestedAt.toISOString(), readyAt: so.readyAt.toISOString(), ready: so.readyAt.getTime() <= Date.now() } : null,
    demo,
  };
}

// ---------------------------------------------------------------------------
// Devices

const DEVICE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function isDeviceId(value: unknown): value is string {
  return typeof value === "string" && DEVICE_ID.test(value);
}

export function startOverReady(wallet: IBeryvaWallet | null): boolean {
  return Boolean(wallet?.startOver && wallet.startOver.readyAt.getTime() <= Date.now());
}

function sameAddresses(a: WalletAddresses, b: WalletAddresses) {
  return a.evm.toLowerCase() === b.evm.toLowerCase() && a.sol === b.sol && a.btc === b.btc;
}

export function validAddresses(a: WalletAddresses): boolean {
  return ADDRESS_PATTERNS.evm.test(a.evm) && ADDRESS_PATTERNS.sol.test(a.sol) && ADDRESS_PATTERNS.btc.test(a.btc);
}

export type RegisterDeviceInput = {
  mode: "setup" | "add";
  deviceId: string;
  signingPublicKey: string;
  challengeId: string;
  deviceSignature: string;
  /** mode "add": proof that this browser opened the wallet (passkey or phrase). */
  lockProof?: string;
  method?: "passkey" | "phrase";
  /** mode "add" with the phrase: the addresses it gives, checked against the account's. */
  addresses?: WalletAddresses;
  /** This browser's previous device (e.g. a wiped PIN), retired by this one. */
  replacesDeviceId?: string;
};

/**
 * A browser joins the wallet as a device. For a new wallet ("setup") the
 * session is enough. For an existing wallet ("add": a new device, or a
 * restore with the phrase) the browser must prove it opened the wallet,
 * with the lock-proof key derived from the phrase: a different phrase is
 * refused ("phrase_mismatch"), so nobody can swap a person's addresses.
 */
export async function registerDevice(actor: KeyActor, input: RegisterDeviceInput): Promise<{ ok: true; deviceId: string } | LockFailure> {
  const denied = await limited("device", actor.userId);
  if (denied) return denied;
  if (!(await hasOpenedBeryva(actor.userId))) return fail("not_opened");
  if (!isDeviceId(input.deviceId) || !(await isDevicePublicKey(input.signingPublicKey))) return fail("bad_input");

  const ch = await consumeChallenge(actor, input.challengeId, "device");
  if (!ch) return fail("challenge_invalid");
  const signed = deviceMessage({
    purpose: "device",
    userId: actor.userId,
    deviceId: input.deviceId,
    challengeId: input.challengeId,
    challenge: ch.value,
    payload: input.signingPublicKey,
  });
  if (!(await verifyDeviceSignature(input.signingPublicKey, signed, input.deviceSignature))) return fail("bad_device_signature");

  const wallet = await getWallet(actor.userId);
  const label = (actor.context.device || "This device").slice(0, 120);
  const oprfKey = newOprfKey();
  try {
    if (input.mode === "setup") {
      if (wallet && !startOverReady(wallet)) return fail("wallet_exists");
      await BeryvaDevice.deleteMany({ userId: oid(actor.userId), status: "pending" });
      await BeryvaDevice.create({
        deviceId: input.deviceId,
        userId: oid(actor.userId),
        label,
        signingPublicKey: input.signingPublicKey,
        status: "pending",
        sessionId: oid(actor.sessionId),
        oprfKey: encryptOprfKey(oprfKey, actor.userId, input.deviceId),
      });
      return { ok: true, deviceId: input.deviceId };
    }

    if (!wallet) return fail("no_wallet");
    const proofOk =
      typeof input.lockProof === "string" &&
      verifyLockProof(
        wallet.lockProofPublicKey,
        lockProofMessage({ purpose: "add_device", userId: actor.userId, challengeId: input.challengeId, challenge: ch.value }),
        input.lockProof
      );
    const addressesOk = !input.addresses || sameAddresses(input.addresses, wallet.addresses);
    if (!proofOk || !addressesOk) return fail(input.method === "phrase" ? "phrase_mismatch" : "bad_proof");

    await BeryvaDevice.create({
      deviceId: input.deviceId,
      userId: oid(actor.userId),
      label,
      signingPublicKey: input.signingPublicKey,
      status: "active",
      lockProofPublicKey: wallet.lockProofPublicKey,
      sessionId: oid(actor.sessionId),
      oprfKey: encryptOprfKey(oprfKey, actor.userId, input.deviceId),
      lastUsedAt: new Date(),
    });
    if (isDeviceId(input.replacesDeviceId) && input.replacesDeviceId !== input.deviceId) {
      await retireDevices({ userId: oid(actor.userId), deviceId: input.replacesDeviceId, status: { $ne: "revoked" } }, "replaced");
    }
    await createGrant(actor, input.method === "phrase" ? "phrase" : "passkey");
    // The browser just opened the wallet: it may add a passkey for this device next.
    await grantElevation(actor, "add_passkey");
    const restored = input.method === "phrase";
    await recordSecurityEvent({
      userId: actor.userId,
      action: restored ? "wallet_restored" : "device_added",
      context: actor.context,
      deviceId: input.deviceId,
      detail: input.method ?? "passkey",
      alert: restored ? "wallet_restored" : "new_device",
    });
    return { ok: true, deviceId: input.deviceId };
  } finally {
    wipe(oprfKey);
  }
}

/** Revokes devices and deletes their OPRF keys: their PIN slots can never be opened again. */
export async function retireDevices(filter: Record<string, unknown>, reason: "removed" | "session_revoked" | "start_over" | "replaced"): Promise<IBeryvaDevice[]> {
  await connectToDatabase();
  const devices = await BeryvaDevice.find(filter);
  if (devices.length === 0) return [];
  await BeryvaDevice.updateMany(
    { _id: { $in: devices.map((d) => d._id) } },
    { $set: { status: "revoked", revokedAt: new Date(), revokedReason: reason, oprfKey: null, pendingOprfKey: null, gateOprfKey: null, gateSetAt: null } }
  );
  return devices;
}

// ---------------------------------------------------------------------------
// PIN attempts

/** What a PIN answer is for. Every one except "new_pin" counts as a try. Phase I-5: "send" confirms one transaction. */
export type PinIntent = "unlock" | "show_phrase" | "change_pin" | "add_passkey" | "new_pin" | "send";
export const PIN_INTENTS: PinIntent[] = ["unlock", "show_phrase", "change_pin", "add_passkey", "new_pin", "send"];

/**
 * After wrong PINs: alerts at 5 and 8, and at 10 the OPRF key is deleted
 * (the PIN on this device is gone for good). Idempotent: each stage alerts
 * once (`alertLevel`).
 */
async function escalate(device: IBeryvaDevice, actor: KeyActor): Promise<void> {
  const f = device.failedAttempts;
  if (f >= PIN_LIMITS.wipeAfter) {
    if (device.pinDisabledAt) return;
    const res = await BeryvaDevice.updateOne(
      { _id: device._id, pinDisabledAt: null },
      { $set: { pinDisabledAt: new Date(), oprfKey: null, pendingOprfKey: null, alertLevel: PIN_LIMITS.wipeAfter } }
    );
    if (res.modifiedCount > 0) {
      await recordSecurityEvent({ userId: device.userId, action: "pin_wiped", context: actor.context, deviceId: device.deviceId, detail: `${f} wrong PINs`, alert: "pin_wiped" });
    }
    return;
  }
  const stage = f >= PIN_LIMITS.secondWaitAfter ? PIN_LIMITS.secondWaitAfter : f >= PIN_LIMITS.firstWaitAfter ? PIN_LIMITS.firstWaitAfter : 0;
  if (stage === 0 || device.alertLevel >= stage) return;
  const res = await BeryvaDevice.updateOne({ _id: device._id, alertLevel: { $lt: stage } }, { $set: { alertLevel: stage } });
  if (res.modifiedCount > 0) {
    await recordSecurityEvent({ userId: device.userId, action: "pin_locked", context: actor.context, deviceId: device.deviceId, detail: `${f} wrong PINs`, alert: "unlock_failed" });
  }
}

export type EvaluateResult =
  | { ok: true; evaluated: string; proofChallengeId: string; proofChallenge: string; attemptsLeft: number }
  | LockFailure;

/**
 * One PIN try: the server's half of the OPRF for this device. Signed by
 * the device key E, so it can only come from this device. Counted as a
 * wrong PIN until a lock proof for the returned challenge arrives.
 */
export async function evaluatePin(
  actor: KeyActor,
  input: { deviceId: string; challengeId: string; blinded: string; intent: PinIntent; signature: string; sendId?: string }
): Promise<EvaluateResult> {
  const denied = await limited("pinEvaluate", actor.userId);
  if (denied) return denied;
  if (!PIN_INTENTS.includes(input.intent) || !isDeviceId(input.deviceId)) return fail("bad_input");
  let blinded: Uint8Array;
  try {
    blinded = fromB64u(input.blinded);
  } catch {
    return fail("bad_input");
  }
  if (blinded.length !== 32) return fail("bad_input");
  // Phase I-5: a PIN for a send is bound to that send's current transaction.
  let sendIntent: { sendId: string; intentHash: string } | null = null;
  if (input.intent === "send") {
    const { approvableIntent } = await import("@/server/beryva/send/send.service");
    const found = await approvableIntent(actor.userId, input.sendId);
    if (!found) return fail("send_unknown");
    sendIntent = { sendId: found.sendId.toString(), intentHash: found.intentHash };
  }

  const ch = await consumeChallenge(actor, input.challengeId, "pin", input.deviceId);
  if (!ch) return fail("challenge_invalid");
  const device = await BeryvaDevice.findOne({ deviceId: input.deviceId, userId: oid(actor.userId) });
  if (!device) return fail("device_unknown");
  if (device.status === "revoked") return fail("device_revoked");
  const signed = deviceMessage({
    purpose: "pin",
    userId: actor.userId,
    deviceId: input.deviceId,
    challengeId: input.challengeId,
    challenge: ch.value,
    payload: `${input.intent}|${input.blinded}`,
  });
  if (!(await verifyDeviceSignature(device.signingPublicKey, signed, input.signature))) return fail("bad_device_signature");

  let key: Uint8Array | null = null;
  let attemptsLeft = PIN_LIMITS.wipeAfter - device.failedAttempts;
  try {
    if (input.intent === "new_pin") {
      // Setting a PIN (a new device, or a change after a fresh check): not a guess, not counted.
      const enc = device.pendingOprfKey ?? (device.pinSetAt ? null : device.oprfKey);
      if (!enc) return fail("bad_input");
      key = decryptOprfKey(enc, actor.userId, device.deviceId);
    } else {
      const wallet = await getWallet(actor.userId);
      if (!wallet || device.status !== "active" || device.lockProofPublicKey !== wallet.lockProofPublicKey) return fail("device_unknown");
      if (!device.pinSetAt) return fail("pin_not_set");
      if (device.pinDisabledAt || !device.oprfKey) return fail("pin_disabled");
      const prior = device.failedAttempts;
      if (prior >= PIN_LIMITS.wipeAfter) {
        await escalate(device, actor);
        return fail("pin_disabled");
      }
      if (prior >= PIN_LIMITS.firstWaitAfter) await escalate(device, actor);
      const wait = waitAfter(prior);
      if (wait && device.lastAttemptAt && device.lastAttemptAt.getTime() + wait > Date.now()) {
        return fail("pin_locked", { lockedUntil: new Date(device.lastAttemptAt.getTime() + wait), attemptsLeft: PIN_LIMITS.wipeAfter - prior });
      }
      // Claim the try atomically: two tries at once can't both pass the count.
      const claimed = await BeryvaDevice.findOneAndUpdate(
        { _id: device._id, failedAttempts: prior, pinDisabledAt: null },
        { $inc: { failedAttempts: 1 }, $set: { lastAttemptAt: new Date() } },
        { new: true }
      );
      if (!claimed?.oprfKey) return fail("challenge_invalid");
      attemptsLeft = PIN_LIMITS.wipeAfter - claimed.failedAttempts;
      key = decryptOprfKey(claimed.oprfKey, actor.userId, device.deviceId);
    }
    let evaluated: Uint8Array;
    try {
      evaluated = oprfEvaluate(key, blinded);
    } catch {
      return fail("bad_input");
    }
    const proof = await createChallenge(actor, `proof:${input.intent}`, { deviceId: device.deviceId, data: sendIntent ?? undefined });
    return { ok: true, evaluated: toB64u(evaluated), proofChallengeId: proof.challengeId, proofChallenge: proof.challenge, attemptsLeft };
  } finally {
    if (key) wipe(key);
  }
}

/**
 * The browser couldn't open its slot (a wrong PIN). The try was already
 * counted when it was answered; this records it and applies the lockout
 * stages straight away instead of at the next try.
 */
export async function reportPinFailure(
  actor: KeyActor,
  input: { deviceId: string; proofChallengeId?: string }
): Promise<{ ok: true; device: DeviceStatusView } | LockFailure> {
  if (!isDeviceId(input.deviceId)) return fail("bad_input");
  if (input.proofChallengeId) await consumeChallenge(actor, input.proofChallengeId, /^proof:/, input.deviceId);
  await connectToDatabase();
  const device = await BeryvaDevice.findOne({ deviceId: input.deviceId, userId: oid(actor.userId) });
  if (!device) return fail("device_unknown");
  await recordSecurityEvent({ userId: actor.userId, action: "unlock_failed", context: actor.context, deviceId: device.deviceId, detail: `${device.failedAttempts} wrong PINs` });
  await escalate(device, actor);
  const fresh = await BeryvaDevice.findById(device._id);
  return { ok: true, device: deviceStatus(fresh!, await getWallet(actor.userId)) };
}

// ---------------------------------------------------------------------------
// Lock proofs

export type ProofResult = { ok: true; intent: PinIntent; unlock: GrantView | null } | LockFailure;

/**
 * The browser opened its PIN slot and signs the challenge with the
 * lock-proof key. Resets the device's wrong-PIN count, then does what the
 * PIN was entered for.
 */
export async function submitProof(actor: KeyActor, input: { challengeId: string; signature: string }): Promise<ProofResult> {
  const denied = await limited("proof", actor.userId);
  if (denied) return denied;
  const ch = await consumeChallenge(actor, input.challengeId, /^proof:/);
  if (!ch || !ch.deviceId) return fail("challenge_invalid");
  const intent = ch.purpose.slice("proof:".length) as PinIntent;
  if (!PIN_INTENTS.includes(intent)) return fail("challenge_invalid");
  const wallet = await getWallet(actor.userId);
  if (!wallet) return fail("no_wallet");
  const device = await BeryvaDevice.findOne({ deviceId: ch.deviceId, userId: oid(actor.userId), status: { $ne: "revoked" } });
  if (!device) return fail("device_unknown");
  const sendIntent = intent === "send" ? (ch.data as { sendId?: string; intentHash?: string } | null) : null;
  if (intent === "send" && (!sendIntent?.sendId || !sendIntent.intentHash)) return fail("challenge_invalid");
  const message =
    intent === "send"
      ? sendProofMessage({ userId: actor.userId, challengeId: input.challengeId, challenge: ch.value, intentHash: sendIntent!.intentHash! })
      : lockProofMessage({ purpose: intent as ProofPurpose, userId: actor.userId, challengeId: input.challengeId, challenge: ch.value });
  if (!verifyLockProof(wallet.lockProofPublicKey, message, input.signature)) return fail("bad_proof");

  const now = new Date();
  const set: Record<string, unknown> = { failedAttempts: 0, alertLevel: 0, lastAttemptAt: null, lastUsedAt: now, sessionId: oid(actor.sessionId) };
  if (intent === "new_pin") {
    if (device.pendingOprfKey) {
      Object.assign(set, { oprfKey: device.pendingOprfKey, pendingOprfKey: null, pinSetAt: now, pinDisabledAt: null });
    } else if (!device.pinSetAt && device.status === "active") {
      set.pinSetAt = now;
    } else {
      return fail("bad_input");
    }
  }
  if (intent === "change_pin") {
    const next = newOprfKey();
    set.pendingOprfKey = encryptOprfKey(next, actor.userId, device.deviceId);
    wipe(next);
  }
  await BeryvaDevice.updateOne({ _id: device._id }, { $set: set });

  if (intent === "unlock") {
    await recordSecurityEvent({ userId: actor.userId, action: "unlock", context: actor.context, deviceId: device.deviceId, detail: "pin" });
  } else if (intent === "show_phrase") {
    await recordSecurityEvent({ userId: actor.userId, action: "show_phrase", context: actor.context, deviceId: device.deviceId, detail: "pin", alert: "phrase_shown" });
  } else if (intent === "new_pin" && device.pendingOprfKey) {
    await recordSecurityEvent({ userId: actor.userId, action: "pin_changed", context: actor.context, deviceId: device.deviceId, alert: "pin_changed" });
  } else if (intent === "add_passkey") {
    await grantElevation(actor, "add_passkey");
  } else if (intent === "send") {
    const { createApproval } = await import("@/server/beryva/send/send.service");
    await createApproval(actor, { sendId: new Types.ObjectId(sendIntent!.sendId!), intentHash: sendIntent!.intentHash!, method: "pin", deviceId: device.deviceId });
  }
  await createGrant(actor, "pin");
  return { ok: true, intent, unlock: await checkGrant(actor.userId, actor.sessionId) };
}

// ---------------------------------------------------------------------------
// Setup

export type SetupInput = {
  deviceId: string;
  challengeId: string;
  lockProofPublicKey: string;
  lockProof: string;
  deviceSignature: string;
  addresses: WalletAddresses;
};

/**
 * A new wallet (or, after a start over's 72-hour wait, a replacement).
 * The browser made the phrase, the person checked 3 words and set a PIN
 * on this device. The server stores the public addresses and the
 * lock-proof public key, and nothing that can open the wallet.
 */
export async function completeSetup(actor: KeyActor, input: SetupInput): Promise<{ ok: true; replaced: boolean } | LockFailure> {
  const denied = await limited("setup", actor.userId);
  if (denied) return denied;
  if (!(await hasOpenedBeryva(actor.userId))) return fail("not_opened");
  if (!isDeviceId(input.deviceId) || !/^0[23][0-9a-f]{64}$/.test(input.lockProofPublicKey) || !validAddresses(input.addresses)) return fail("bad_input");
  const ch = await consumeChallenge(actor, input.challengeId, "setup", input.deviceId);
  if (!ch) return fail("challenge_invalid");
  const device = await BeryvaDevice.findOne({ deviceId: input.deviceId, userId: oid(actor.userId), status: "pending" });
  if (!device) return fail("device_unknown");
  const a = input.addresses;
  const signed = deviceMessage({
    purpose: "setup",
    userId: actor.userId,
    deviceId: input.deviceId,
    challengeId: input.challengeId,
    challenge: ch.value,
    payload: `${input.lockProofPublicKey}|${a.evm}|${a.sol}|${a.btc}`,
  });
  if (!(await verifyDeviceSignature(device.signingPublicKey, signed, input.deviceSignature))) return fail("bad_device_signature");
  const proofMessage = lockProofMessage({ purpose: "setup", userId: actor.userId, challengeId: input.challengeId, challenge: ch.value });
  if (!verifyLockProof(input.lockProofPublicKey, proofMessage, input.lockProof)) return fail("bad_proof");

  const now = new Date();
  const existing = await getWallet(actor.userId);
  let replaced = false;
  if (existing) {
    if (!startOverReady(existing)) return fail("wallet_exists");
    const swapped = await BeryvaWallet.updateOne(
      { _id: existing._id, "startOver.readyAt": { $lte: now } },
      {
        $set: { addresses: a, lockProofPublicKey: input.lockProofPublicKey, phraseConfirmedAt: now, startOver: null },
        $push: { previous: { addresses: existing.addresses, lockProofPublicKey: existing.lockProofPublicKey, createdAt: existing.createdAt, replacedAt: now } },
      }
    );
    if (swapped.modifiedCount === 0) return fail("wallet_exists");
    replaced = true;
    await retireDevices({ userId: oid(actor.userId), deviceId: { $ne: input.deviceId }, status: { $ne: "revoked" } }, "start_over");
    await BeryvaPasskey.deleteMany({ userId: oid(actor.userId) });
  } else {
    try {
      await BeryvaWallet.create({ userId: oid(actor.userId), addresses: a, lockProofPublicKey: input.lockProofPublicKey, phraseConfirmedAt: now });
    } catch (err) {
      if ((err as { code?: number }).code === 11000) return fail("wallet_exists");
      throw err;
    }
  }
  await BeryvaDevice.updateOne(
    { _id: device._id },
    { $set: { status: "active", lockProofPublicKey: input.lockProofPublicKey, pinSetAt: now, failedAttempts: 0, lastUsedAt: now, sessionId: oid(actor.sessionId) } }
  );
  await createGrant(actor, "setup");
  await grantElevation(actor, "add_passkey");
  await recordSecurityEvent({
    userId: actor.userId,
    action: replaced ? "start_over_completed" : "wallet_created",
    context: actor.context,
    deviceId: input.deviceId,
    alert: replaced ? "start_over_completed" : "wallet_created",
  });
  return { ok: true, replaced };
}

// ---------------------------------------------------------------------------
// Managing devices

export interface DeviceListItem {
  deviceId: string;
  label: string;
  addedAt: string;
  lastUsedAt: string | null;
  pinDisabled: boolean;
}

export async function listDevices(userId: string): Promise<DeviceListItem[]> {
  await connectToDatabase();
  const wallet = await getWallet(userId);
  if (!wallet) return [];
  const rows = await BeryvaDevice.find({ userId: oid(userId), status: "active", lockProofPublicKey: wallet.lockProofPublicKey }).sort({ createdAt: 1 }).lean();
  return rows.map((d) => ({
    deviceId: d.deviceId,
    label: d.label,
    addedAt: d.createdAt.toISOString(),
    lastUsedAt: d.lastUsedAt ? d.lastUsedAt.toISOString() : null,
    pinDisabled: Boolean(d.pinDisabledAt) || !d.oprfKey,
  }));
}

/** Removes a device (unlocked only): its OPRF key is deleted, so its PIN never works again. */
export async function revokeDevice(actor: KeyActor, deviceId: string): Promise<{ ok: true } | LockFailure> {
  const denied = await limited("manage", actor.userId);
  if (denied) return denied;
  if (!(await checkGrant(actor.userId, actor.sessionId))) return fail("locked");
  if (!isDeviceId(deviceId)) return fail("device_unknown");
  const gone = await retireDevices({ userId: oid(actor.userId), deviceId, status: { $ne: "revoked" } }, "removed");
  if (gone.length === 0) return fail("device_unknown");
  await recordSecurityEvent({ userId: actor.userId, action: "device_revoked", context: actor.context, deviceId, detail: "removed", alert: "device_revoked" });
  return { ok: true };
}

/**
 * Settings, Devices: logging a Beryl session out also revokes the Beryva
 * devices last used with it, so a lost phone's PIN stops working
 * (docs/beryva-key-design.md 6.5). Never throws into the session code.
 */
export async function revokeBeryvaDevicesForSessions(userId: string | Types.ObjectId, sessionIds: Types.ObjectId[], context: BeryvaRequestContext): Promise<void> {
  if (sessionIds.length === 0) return;
  try {
    const gone = await retireDevices({ userId: oid(userId), sessionId: { $in: sessionIds }, status: { $ne: "revoked" } }, "session_revoked");
    await BeryvaUnlock.deleteMany({ sessionId: { $in: sessionIds } });
    for (const d of gone) {
      await recordSecurityEvent({ userId, action: "device_revoked", context, deviceId: d.deviceId, detail: "session logged out", alert: "device_revoked" });
    }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error("[beryva] couldn't revoke BitKorra devices for logged-out sessions.", err instanceof Error ? err.message : err);
  }
}

export const START_OVER_WAIT_MS = START_OVER_WAIT_HOURS * 60 * 60 * 1000;
