import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { Types } from "mongoose";

vi.mock("@/server/lib/session", () => ({ getCurrentSession: vi.fn() }));

import { NextRequest } from "next/server";
import { User } from "@/models/User";
import { Notification, Session } from "@/models/Misc";
import { BeryvaWallet } from "@/models/beryva/BeryvaWallet";
import { BeryvaDevice } from "@/models/beryva/BeryvaDevice";
import { BeryvaPasskey } from "@/models/beryva/BeryvaPasskey";
import { BeryvaUnlock } from "@/models/beryva/BeryvaUnlock";
import { BeryvaChallenge } from "@/models/beryva/BeryvaChallenge";
import { WalletAuditLog } from "@/models/beryva/WalletAuditLog";
import { getCurrentSession } from "@/server/lib/session";
import { openBeryva } from "@/server/beryva/account.service";
import {
  checkGrant,
  completeSetup,
  createChallenge,
  evaluatePin,
  getKeyStatus,
  lockSession,
  registerDevice,
  reportPinFailure,
  revokeDevice,
  submitProof,
  type KeyActor,
  type PinIntent,
} from "@/server/beryva/lock/lock.service";
import { authenticatePasskey, passkeyAuthenticationOptions, passkeyRegistrationOptions, registerPasskey, removePasskey } from "@/server/beryva/lock/passkey.service";
import { cancelStartOver, requestStartOver, sendStartOverCode } from "@/server/beryva/lock/start-over.service";
import { clearAssetCacheForTests, walletAssets } from "@/server/beryva/lock/assets.service";
import { setChainReaderForTests, ChainUnavailableError } from "@/server/beryva/chain-reader";
import { setMultichainReaderForTests, NetworkUnavailableError } from "@/server/beryva/multichain-reader";
import { revokeOtherSessions, revokeSession } from "@/server/services/session.service";
import { getLastCapturedEmail } from "@/server/services/email/email-provider";
import { listNotifications } from "@/server/services/notification.service";
import { GET as statusRoute } from "@/app/api/beryva/keys/status/route";
import { POST as pinRoute } from "@/app/api/beryva/keys/pin/route";
import { GET as linkedListRoute } from "@/app/api/beryva/wallets/route";
import { deriveWallet, lockProofKeyFromEntropy } from "@/lib/beryva/keys/derive";
import { entropyToWords, newEntropy } from "@/lib/beryva/keys/phrase";
import { deviceSlotKey, openSlot, passkeySlotKey, sealSlot, slotAad, stretchPin, type SealedSlot } from "@/lib/beryva/keys/slots";
import { oprfBlind, oprfFinalize } from "@/lib/beryva/oprf";
import { deviceMessage, lockProofMessage, signLockProof, type ProofPurpose } from "@/lib/beryva/lock-proof";
import { buf, fromB64u, toB64u, toHex, utf8 } from "@/lib/beryva/keys/bytes";
import { LOCK_TIMINGS, PIN_LIMITS } from "@/lib/beryva/limits";
import { SoftAuthenticator } from "@/tests/helpers/soft-authenticator";

// Phase I-4: the Beryva lock on the server, driven by a simulated browser that
// does exactly what the key worker does (device keys, OPRF, slots, proofs).
// The PIN goes straight into the OPRF here; Argon2id is checked separately.

const ORIGIN = "https://beryl.example";

let n = 0;
async function makeUser() {
  n += 1;
  const user = await User.create({ email: `lock${n}@example.test`, name: `Lock User ${n}`, username: `lockuser${n}` });
  await openBeryva(user._id);
  return user._id.toString();
}

async function makeSession(userId: string) {
  return (await Session.create({ userId, refreshTokenHash: "x", deviceName: "Chrome on Windows", browser: "Chrome", os: "Windows" }))._id.toString();
}

const actorFor = (userId: string, sessionId: string): KeyActor => ({ userId, sessionId, context: { sessionId, device: "Chrome on Windows", ip: "203.0.113.9" } });

/** The browser side: this device's keys (D, E) and its PIN slot, as the key worker keeps them. */
class Browser {
  deviceId = randomUUID();
  hmacKey!: CryptoKey;
  signKey!: CryptoKey;
  spki = "";
  slot: SealedSlot | null = null;
  constructor(
    public actor: KeyActor,
    public entropy: Uint8Array
  ) {}
  async init() {
    this.hmacKey = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256", length: 256 }, false, ["sign"]);
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
    this.signKey = pair.privateKey;
    this.spki = toB64u(new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey)));
    return this;
  }
  async sign(message: string, key = this.signKey) {
    return toB64u(new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, buf(utf8(message)))));
  }
  get wallet() {
    return deriveWallet(this.entropy);
  }
  proof(purpose: ProofPurpose, challengeId: string, challenge: string, entropy = this.entropy) {
    const { privateKey } = lockProofKeyFromEntropy(entropy);
    return signLockProof(privateKey, lockProofMessage({ purpose, userId: this.actor.userId, challengeId, challenge }));
  }
  aad() {
    return slotAad({ userId: this.actor.userId, lockProofPublicKey: this.wallet.lockProofPublicKey, kind: "device", id: this.deviceId });
  }
  async register(mode: "setup" | "add", extra: { method?: "passkey" | "phrase"; proofEntropy?: Uint8Array; addresses?: ReturnType<typeof deriveWallet>["addresses"] } = {}) {
    const ch = await createChallenge(this.actor, "device");
    const msg = deviceMessage({ purpose: "device", userId: this.actor.userId, deviceId: this.deviceId, challengeId: ch.challengeId, challenge: ch.challenge, payload: this.spki });
    return registerDevice(this.actor, {
      mode,
      deviceId: this.deviceId,
      signingPublicKey: this.spki,
      challengeId: ch.challengeId,
      deviceSignature: await this.sign(msg),
      ...(mode === "add" ? { lockProof: this.proof("add_device", ch.challengeId, ch.challenge, extra.proofEntropy), method: extra.method ?? "phrase" } : {}),
      ...(extra.addresses ? { addresses: extra.addresses } : {}),
    });
  }
  /** One PIN answer from the server. */
  async evaluate(pin: string, intent: PinIntent, opts: { signer?: CryptoKey } = {}) {
    const ch = await createChallenge(this.actor, "pin", { deviceId: this.deviceId });
    const input = utf8(pin);
    const b = oprfBlind(input);
    const blinded = toB64u(b.blindedElement);
    const msg = deviceMessage({ purpose: "pin", userId: this.actor.userId, deviceId: this.deviceId, challengeId: ch.challengeId, challenge: ch.challenge, payload: `${intent}|${blinded}` });
    const result = await evaluatePin(this.actor, { deviceId: this.deviceId, challengeId: ch.challengeId, blinded, intent, signature: await this.sign(msg, opts.signer) });
    return { result, input, blind: b.blind };
  }
  async setPin(pin: string, opts: { proof?: boolean } = {}) {
    const { result, input, blind } = await this.evaluate(pin, "new_pin");
    if (!result.ok) throw new Error(`new_pin refused: ${result.reason}`);
    const key = await deviceSlotKey(this.hmacKey, oprfFinalize(input, blind, fromB64u(result.evaluated)));
    this.slot = await sealSlot(key, this.entropy, this.aad());
    if (opts.proof) {
      const proved = await submitProof(this.actor, { challengeId: result.proofChallengeId, signature: this.proof("new_pin", result.proofChallengeId, result.proofChallenge) });
      if (!proved.ok) throw new Error(`proof refused: ${proved.reason}`);
    }
  }
  async finishSetup() {
    const ch = await createChallenge(this.actor, "setup", { deviceId: this.deviceId });
    const w = this.wallet;
    const a = w.addresses;
    const msg = deviceMessage({
      purpose: "setup",
      userId: this.actor.userId,
      deviceId: this.deviceId,
      challengeId: ch.challengeId,
      challenge: ch.challenge,
      payload: `${w.lockProofPublicKey}|${a.evm}|${a.sol}|${a.btc}`,
    });
    return completeSetup(this.actor, {
      deviceId: this.deviceId,
      challengeId: ch.challengeId,
      lockProofPublicKey: w.lockProofPublicKey,
      lockProof: this.proof("setup", ch.challengeId, ch.challenge),
      deviceSignature: await this.sign(msg),
      addresses: a,
    });
  }
  /** A PIN try the way the page runs it: a wrong PIN is reported, a right one is proved. */
  async tryPin(pin: string, intent: Exclude<PinIntent, "new_pin"> = "unlock", opts: { report?: boolean } = {}) {
    const { result, input, blind } = await this.evaluate(pin, intent);
    if (!result.ok) return result;
    const key = await deviceSlotKey(this.hmacKey, oprfFinalize(input, blind, fromB64u(result.evaluated)));
    const opened = this.slot ? await openSlot(key, this.slot, this.aad()) : null;
    if (!opened) {
      if (opts.report !== false) await reportPinFailure(this.actor, { deviceId: this.deviceId, proofChallengeId: result.proofChallengeId });
      return { ok: false as const, reason: "wrong_pin" as const };
    }
    return submitProof(this.actor, { challengeId: result.proofChallengeId, signature: this.proof(intent, result.proofChallengeId, result.proofChallenge, opened) });
  }
}

/** A user with a wallet, set up on one browser with PIN 482913. */
async function walletUser(pin = "482913") {
  const userId = await makeUser();
  const sessionId = await makeSession(userId);
  const actor = actorFor(userId, sessionId);
  const browser = await new Browser(actor, newEntropy()).init();
  expect(await browser.register("setup")).toMatchObject({ ok: true });
  await browser.setPin(pin);
  expect(await browser.finishSetup()).toEqual({ ok: true, replaced: false });
  return { userId, sessionId, actor, browser };
}

const rewindLastAttempt = (deviceId: string) => BeryvaDevice.updateOne({ deviceId }, { $set: { lastAttemptAt: new Date(Date.now() - 2 * 60 * 60 * 1000) } });

beforeAll(async () => {
  await Promise.all([
    BeryvaWallet.createIndexes(),
    BeryvaDevice.createIndexes(),
    BeryvaPasskey.createIndexes(),
    BeryvaUnlock.createIndexes(),
    BeryvaChallenge.createIndexes(),
    Notification.createIndexes(),
  ]);
});

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_APP_URL", ORIGIN);
  vi.stubEnv("BERYVA_ENABLED", "true");
  clearAssetCacheForTests();
});

afterEach(() => {
  vi.unstubAllEnvs();
  setChainReaderForTests(null);
  setMultichainReaderForTests(null);
  vi.mocked(getCurrentSession).mockReset();
});

describe("setup", () => {
  it("stores public addresses and the lock-proof public key only, unlocks the session, audits and alerts", async () => {
    const { userId, sessionId, browser } = await walletUser();
    const wallet = await BeryvaWallet.findOne({ userId }).lean();
    expect(wallet!.addresses).toEqual(browser.wallet.addresses);
    expect(wallet!.lockProofPublicKey).toBe(browser.wallet.lockProofPublicKey);

    // Nothing that can open the wallet is anywhere in the database.
    const everything = JSON.stringify([
      await BeryvaWallet.find({ userId }).lean(),
      await BeryvaDevice.find({ userId }).lean(),
      await BeryvaChallenge.find({ userId }).lean(),
      await WalletAuditLog.find({ userId }).lean(),
    ]);
    expect(everything).not.toContain(toHex(browser.entropy));
    expect(everything).not.toContain(entropyToWords(browser.entropy).slice(0, 3).join(" "));
    expect(everything).not.toContain(toB64u(browser.entropy));
    const device = await BeryvaDevice.findOne({ deviceId: browser.deviceId }).lean();
    expect(device).toMatchObject({ status: "active", failedAttempts: 0 });
    expect(device!.oprfKey).toMatchObject({ iv: expect.any(String), ct: expect.any(String), tag: expect.any(String) }); // encrypted with the server secret

    expect(await checkGrant(userId, sessionId)).not.toBeNull();
    expect(await WalletAuditLog.findOne({ userId, action: "wallet_created" }).lean()).toMatchObject({ device: "Chrome on Windows", ip: "203.0.113.9" });
    const notes = await listNotifications(userId, {});
    expect(notes.items[0]).toMatchObject({ type: "beryva_security", detail: "wallet_created", href: "/wallet/security" });
    expect(getLastCapturedEmail(`lock${n}@example.test`)?.subject).toBe("Your BitKorra wallet was created");
  });

  it("refuses a second wallet, a forged lock proof, a reused challenge and another session's challenge", async () => {
    const { actor, browser } = await walletUser();
    const again = await new Browser(actor, newEntropy()).init();
    expect(await again.register("setup")).toEqual({ ok: false, reason: "wallet_exists" });

    const userId = await makeUser();
    const actor2 = actorFor(userId, await makeSession(userId));
    const b2 = await new Browser(actor2, newEntropy()).init();
    await b2.register("setup");
    await b2.setPin("482913");
    const ch = await createChallenge(actor2, "setup", { deviceId: b2.deviceId });
    const w = b2.wallet;
    const payload = `${w.lockProofPublicKey}|${w.addresses.evm}|${w.addresses.sol}|${w.addresses.btc}`;
    const devSig = await b2.sign(deviceMessage({ purpose: "setup", userId, deviceId: b2.deviceId, challengeId: ch.challengeId, challenge: ch.challenge, payload }));
    const forged = await completeSetup(actor2, {
      deviceId: b2.deviceId,
      challengeId: ch.challengeId,
      lockProofPublicKey: w.lockProofPublicKey,
      lockProof: b2.proof("setup", ch.challengeId, ch.challenge, newEntropy()),
      deviceSignature: devSig,
      addresses: w.addresses,
    });
    expect(forged).toEqual({ ok: false, reason: "bad_proof" });
    const reused = await completeSetup(actor2, {
      deviceId: b2.deviceId,
      challengeId: ch.challengeId,
      lockProofPublicKey: w.lockProofPublicKey,
      lockProof: b2.proof("setup", ch.challengeId, ch.challenge),
      deviceSignature: devSig,
      addresses: w.addresses,
    });
    expect(reused).toEqual({ ok: false, reason: "challenge_invalid" });

    // A challenge from another Beryl session can't be used.
    const other = actorFor(userId, await makeSession(userId));
    const foreign = await createChallenge(other, "pin", { deviceId: browser.deviceId });
    expect(
      await evaluatePin(actor2, { deviceId: b2.deviceId, challengeId: foreign.challengeId, blinded: toB64u(oprfBlind(utf8("1")).blindedElement), intent: "new_pin", signature: "x" })
    ).toEqual({ ok: false, reason: "challenge_invalid" });
  });
});

describe("PIN attempts", () => {
  it("the right PIN unlocks and resets the count; a wrong one is counted", async () => {
    const { userId, sessionId, browser } = await walletUser();
    await lockSession(userId, sessionId);
    expect(await checkGrant(userId, sessionId)).toBeNull();
    expect(await browser.tryPin("111222")).toEqual({ ok: false, reason: "wrong_pin" });
    expect((await BeryvaDevice.findOne({ deviceId: browser.deviceId }).lean())!.failedAttempts).toBe(1);
    expect(await browser.tryPin("482913")).toMatchObject({ ok: true, intent: "unlock" });
    expect((await BeryvaDevice.findOne({ deviceId: browser.deviceId }).lean())!.failedAttempts).toBe(0);
    expect(await checkGrant(userId, sessionId)).not.toBeNull();
    expect(await WalletAuditLog.countDocuments({ userId, action: "unlock_failed" })).toBe(1);
    expect(await WalletAuditLog.countDocuments({ userId, action: "unlock" })).toBe(1);
  });

  it("waits after 5 and 8 wrong PINs with alerts, and after 10 deletes the device's OPRF key so even the right PIN never works again", async () => {
    const { userId, browser } = await walletUser();
    for (let i = 1; i <= 5; i++) expect(await browser.tryPin(`10000${i}`)).toMatchObject({ ok: false });
    // The 6th try has to wait 5 minutes.
    const locked = await browser.tryPin("482913");
    expect(locked).toMatchObject({ ok: false, reason: "pin_locked", attemptsLeft: 5 });
    expect((locked as { lockedUntil: Date }).lockedUntil.getTime()).toBeGreaterThan(Date.now() + 4 * 60_000);
    expect(await WalletAuditLog.countDocuments({ userId, action: "pin_locked" })).toBe(1);
    expect((await listNotifications(userId, {})).items[0]).toMatchObject({ detail: "unlock_failed" });

    for (let i = 6; i <= 10; i++) {
      await rewindLastAttempt(browser.deviceId);
      expect(await browser.tryPin(`20000${i % 10}`)).toMatchObject({ ok: false });
    }
    expect(await WalletAuditLog.countDocuments({ userId, action: "pin_locked" })).toBe(2); // at 5 and at 8
    const device = await BeryvaDevice.findOne({ deviceId: browser.deviceId }).lean();
    expect(device).toMatchObject({ failedAttempts: PIN_LIMITS.wipeAfter, oprfKey: null });
    expect(device!.pinDisabledAt).toBeInstanceOf(Date);
    expect(await WalletAuditLog.countDocuments({ userId, action: "pin_wiped" })).toBe(1);
    expect(getLastCapturedEmail(`lock${n}@example.test`)?.subject).toBe("Your BitKorra PIN was turned off on a device");

    await rewindLastAttempt(browser.deviceId);
    expect(await browser.tryPin("482913")).toEqual({ ok: false, reason: "pin_disabled" });
  });

  it("a client that never reports wrong PINs is still counted at each answer, and wiped after 10", async () => {
    const { browser } = await walletUser();
    for (let i = 0; i < PIN_LIMITS.wipeAfter; i++) {
      await rewindLastAttempt(browser.deviceId);
      const r = await browser.tryPin(`3000${String(i).padStart(2, "0")}`, "unlock", { report: false });
      expect(r).toMatchObject({ ok: false, reason: "wrong_pin" });
    }
    await rewindLastAttempt(browser.deviceId);
    expect(await browser.tryPin("482913")).toEqual({ ok: false, reason: "pin_disabled" });
    expect((await BeryvaDevice.findOne({ deviceId: browser.deviceId }).lean())!.oprfKey).toBeNull();
  });

  it("only this device can try: another key's signature or another user's device is refused", async () => {
    const { browser } = await walletUser();
    const stranger = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
    expect((await browser.evaluate("482913", "unlock", { signer: stranger.privateKey })).result).toEqual({ ok: false, reason: "bad_device_signature" });
    const other = await walletUser();
    const thief = Object.assign(await new Browser(other.actor, other.browser.entropy).init(), { deviceId: browser.deviceId });
    expect((await thief.evaluate("482913", "unlock")).result).toEqual({ ok: false, reason: "device_unknown" });
  });

  it("change PIN: a fresh check, then the new PIN with a new server key; the old PIN stops working", async () => {
    const { userId, browser } = await walletUser();
    expect(await browser.tryPin("482913", "change_pin")).toMatchObject({ ok: true });
    await browser.setPin("730518", { proof: true });
    expect(await WalletAuditLog.countDocuments({ userId, action: "pin_changed" })).toBe(1);
    expect(await browser.tryPin("730518")).toMatchObject({ ok: true });
    expect(await browser.tryPin("482913")).toMatchObject({ ok: false, reason: "wrong_pin" });
  });

  it("Argon2id stretches the PIN the same way every time, salted by user and device", async () => {
    const a = await stretchPin("482913", "u1", "d1");
    expect(toHex(await stretchPin("482913", "u1", "d1"))).toBe(toHex(a));
    expect(toHex(await stretchPin("482913", "u1", "d2"))).not.toBe(toHex(a));
    expect(a).toHaveLength(32);
  });
});

describe("devices", () => {
  it("removing a device kills its PIN (unlocked only), with an alert", async () => {
    const { userId, sessionId, actor, browser } = await walletUser();
    await lockSession(userId, sessionId);
    expect(await revokeDevice(actor, browser.deviceId)).toEqual({ ok: false, reason: "locked" });
    expect(await browser.tryPin("482913")).toMatchObject({ ok: true });
    expect(await revokeDevice(actor, browser.deviceId)).toEqual({ ok: true });
    expect(await BeryvaDevice.findOne({ deviceId: browser.deviceId }).lean()).toMatchObject({ status: "revoked", oprfKey: null, revokedReason: "removed" });
    expect(await browser.tryPin("482913")).toEqual({ ok: false, reason: "device_revoked" });
    expect((await listNotifications(userId, {})).items[0]).toMatchObject({ detail: "device_revoked" });
  });

  it("Settings, Devices: logging a session out revokes the BitKorra device last used with it", async () => {
    const { userId, browser } = await walletUser();
    const current = await makeSession(userId);
    expect(await revokeSession(userId, current, browser.actor.sessionId)).toEqual({ ok: true, revoked: 1 });
    expect(await BeryvaDevice.findOne({ deviceId: browser.deviceId }).lean()).toMatchObject({ status: "revoked", revokedReason: "session_revoked", oprfKey: null });
    expect(await WalletAuditLog.countDocuments({ userId, action: "device_revoked" })).toBe(1);

    const other = await walletUser();
    const keep = await makeSession(other.userId);
    await revokeOtherSessions(other.userId, keep);
    expect(await BeryvaDevice.findOne({ deviceId: other.browser.deviceId }).lean()).toMatchObject({ status: "revoked" });
  });

  it("restore with the phrase: the same phrase joins as a new device; another phrase or other addresses are refused", async () => {
    const { userId, actor, browser } = await walletUser();
    const otherSession = actorFor(userId, await makeSession(userId));
    const wrong = await new Browser(otherSession, newEntropy()).init();
    expect(await wrong.register("add", { method: "phrase", addresses: wrong.wallet.addresses })).toEqual({ ok: false, reason: "phrase_mismatch" });
    const sneaky = await new Browser(otherSession, browser.entropy).init();
    expect(await sneaky.register("add", { method: "phrase", addresses: wrong.wallet.addresses })).toEqual({ ok: false, reason: "phrase_mismatch" });

    const restored = await new Browser(otherSession, browser.entropy).init();
    expect(await restored.register("add", { method: "phrase", addresses: browser.wallet.addresses })).toMatchObject({ ok: true });
    await restored.setPin("615204", { proof: true });
    expect(await restored.tryPin("615204")).toMatchObject({ ok: true });
    expect(await WalletAuditLog.countDocuments({ userId, action: "wallet_restored" })).toBe(1);
    expect((await listNotifications(userId, {})).items.map((x) => x.detail)).toContain("wallet_restored");
    // The first device keeps its own PIN.
    expect(await browser.tryPin("482913")).toMatchObject({ ok: true });
    void actor;
  });
});

describe("unlock grants and timings", () => {
  it("ends after 5 minutes idle or 30 in total; activity extends the idle time", async () => {
    const { userId, sessionId } = await walletUser();
    expect(await checkGrant(userId, sessionId)).not.toBeNull();
    const idleOut = new Date(Date.now() - LOCK_TIMINGS.idleMinutes * 60_000 - 1000);
    await BeryvaUnlock.updateOne({ sessionId }, { $set: { lastActiveAt: idleOut } });
    expect(await checkGrant(userId, sessionId)).toBeNull();
    expect(await BeryvaUnlock.countDocuments({ sessionId })).toBe(0);

    const { userId: u2, sessionId: s2 } = await walletUser();
    await BeryvaUnlock.updateOne({ sessionId: s2 }, { $set: { lastActiveAt: new Date(Date.now() - 60_000) } });
    const touched = await checkGrant(u2, s2);
    expect(new Date(touched!.idleExpiresAt).getTime()).toBeGreaterThan(Date.now() + 4.9 * 60_000);
    await BeryvaUnlock.updateOne({ sessionId: s2 }, { $set: { expiresAt: new Date(Date.now() - 1) } });
    expect(await checkGrant(u2, s2)).toBeNull();
    expect(LOCK_TIMINGS).toMatchObject({ idleMinutes: 5, totalMinutes: 30 });
  });

  it("a grant belongs to one session: another session of the same user is locked", async () => {
    const { userId } = await walletUser();
    const other = await makeSession(userId);
    expect(await checkGrant(userId, other)).toBeNull();
    const status = await getKeyStatus(actorFor(userId, other));
    expect(status).toMatchObject({ hasWallet: true, unlocked: false, addresses: null });
  });
});

describe("start over", () => {
  it("email code, 72-hour wait, cancel needs the lock, then a new wallet replaces the old one", async () => {
    const { userId, sessionId, actor, browser } = await walletUser();
    await lockSession(userId, sessionId);
    expect(await sendStartOverCode(actor)).toEqual({ ok: true });
    const email = getLastCapturedEmail(`lock${n}@example.test`)!;
    const code = /Your code is (\d{6})/.exec(email.text)![1]!;
    expect(await requestStartOver(actor, { code: code === "000000" ? "000001" : "000000" })).toEqual({ ok: false, reason: "code_invalid" });
    const started = await requestStartOver(actor, { code });
    expect(started.ok).toBe(true);
    const readyAt = new Date((started as { readyAt: string }).readyAt).getTime();
    expect(readyAt - Date.now()).toBeGreaterThan(71.9 * 60 * 60 * 1000);
    expect((await listNotifications(userId, {})).items[0]).toMatchObject({ detail: "start_over_requested" });

    // Not before the wait is over.
    const early = await new Browser(actor, newEntropy()).init();
    expect(await early.register("setup")).toEqual({ ok: false, reason: "wallet_exists" });
    // Cancelling needs the wallet unlocked.
    expect(await cancelStartOver(actor)).toEqual({ ok: false, reason: "locked" });
    expect(await browser.tryPin("482913")).toMatchObject({ ok: true });
    expect(await cancelStartOver(actor)).toEqual({ ok: true });
    expect((await BeryvaWallet.findOne({ userId }).lean())!.startOver).toBeNull();

    // Again, and this time the wait passes.
    await sendStartOverCode(actor);
    const code2 = /Your code is (\d{6})/.exec(getLastCapturedEmail(`lock${n}@example.test`)!.text)![1]!;
    expect((await requestStartOver(actor, { code: code2 })).ok).toBe(true);
    await BeryvaWallet.updateOne({ userId }, { $set: { "startOver.readyAt": new Date(Date.now() - 1000) } });
    const fresh = await new Browser(actor, newEntropy()).init();
    expect(await fresh.register("setup")).toMatchObject({ ok: true });
    await fresh.setPin("905127");
    expect(await fresh.finishSetup()).toEqual({ ok: true, replaced: true });
    const wallet = await BeryvaWallet.findOne({ userId }).lean();
    expect(wallet!.addresses).toEqual(fresh.wallet.addresses);
    expect(wallet!.previous[0]!.addresses).toEqual(browser.wallet.addresses);
    expect(await BeryvaDevice.findOne({ deviceId: browser.deviceId }).lean()).toMatchObject({ status: "revoked", revokedReason: "start_over" });
    expect(await WalletAuditLog.countDocuments({ userId, action: { $in: ["start_over_requested", "start_over_cancelled", "start_over_completed"] } })).toBe(4);
  });
});

describe("passkeys", () => {
  async function addPasskey(ctx: Awaited<ReturnType<typeof walletUser>>, authenticator: SoftAuthenticator) {
    const opts = await passkeyRegistrationOptions(ctx.actor);
    if (!opts.ok) throw new Error(opts.reason);
    // Standard algorithms only (EdDSA, ES256, RS256), user verification required, a discoverable credential.
    expect(opts.options.pubKeyCredParams.map((p) => p.alg)).toEqual([-8, -7, -257]);
    expect(opts.options.authenticatorSelection).toMatchObject({ residentKey: "required", userVerification: "required" });
    const prf = authenticator.prf(opts.prfSalt);
    const slot = await sealSlot(
      await passkeySlotKey(prf),
      ctx.browser.entropy,
      slotAad({ userId: ctx.userId, lockProofPublicKey: ctx.browser.wallet.lockProofPublicKey, kind: "passkey", id: authenticator.id })
    );
    return registerPasskey(ctx.actor, { challengeId: opts.challengeId, response: authenticator.register(opts.options.challenge) as never, slot, label: "Test passkey" });
  }

  it("registers (right after setup) and verifies with user verification; unlock, then open the wallet with PRF", async () => {
    const ctx = await walletUser();
    const auth = new SoftAuthenticator("beryl.example", ORIGIN);
    const added = await addPasskey(ctx, auth);
    expect(added).toMatchObject({ ok: true, passkey: { canOpenWallet: true } });
    expect((await listNotifications(ctx.userId, {})).items[0]).toMatchObject({ detail: "passkey_added" });

    await lockSession(ctx.userId, ctx.sessionId);
    const opts = await passkeyAuthenticationOptions(ctx.actor, { intent: "unlock" });
    if (!opts.ok) throw new Error(opts.reason);
    const unlocked = await authenticatePasskey(ctx.actor, { challengeId: opts.challengeId, response: auth.authenticate(opts.options.challenge) as never });
    expect(unlocked).toMatchObject({ ok: true, intent: "unlock", slot: null });
    expect(await checkGrant(ctx.userId, ctx.sessionId)).not.toBeNull();

    const phraseOpts = await passkeyAuthenticationOptions(ctx.actor, { intent: "show_phrase" });
    if (!phraseOpts.ok) throw new Error(phraseOpts.reason);
    const shown = await authenticatePasskey(ctx.actor, { challengeId: phraseOpts.challengeId, response: auth.authenticate(phraseOpts.options.challenge) as never });
    if (!shown.ok) throw new Error(shown.reason);
    const opened = await openSlot(
      await passkeySlotKey(auth.prf(phraseOpts.prfSalts[auth.id]!)),
      shown.slot!,
      slotAad({ userId: ctx.userId, lockProofPublicKey: shown.lockProofPublicKey, kind: "passkey", id: auth.id })
    );
    expect(toHex(opened!)).toBe(toHex(ctx.browser.entropy));
    expect(await WalletAuditLog.countDocuments({ userId: ctx.userId, action: "show_phrase" })).toBe(1);
    expect((await listNotifications(ctx.userId, {})).items[0]).toMatchObject({ detail: "phrase_shown" });
    expect((await BeryvaPasskey.findOne({ credentialId: auth.id }).lean())!.counter).toBe(2);
  });

  it("needs a fresh check to add one; refuses another origin, a missing user verification and a reused challenge", async () => {
    const ctx = await walletUser();
    const auth = new SoftAuthenticator("beryl.example", ORIGIN);
    expect(await addPasskey(ctx, auth)).toMatchObject({ ok: true });
    // The setup's one-time permission is used up.
    expect(await passkeyRegistrationOptions(ctx.actor)).toEqual({ ok: false, reason: "elevation_required" });

    const opts = await passkeyAuthenticationOptions(ctx.actor, { intent: "unlock" });
    if (!opts.ok) throw new Error(opts.reason);
    expect(await authenticatePasskey(ctx.actor, { challengeId: opts.challengeId, response: auth.authenticate(opts.options.challenge, { origin: "https://evil.example" }) as never })).toEqual({
      ok: false,
      reason: "passkey_failed",
    });
    expect(await authenticatePasskey(ctx.actor, { challengeId: opts.challengeId, response: auth.authenticate(opts.options.challenge) as never })).toEqual({
      ok: false,
      reason: "challenge_invalid",
    });
    const opts2 = await passkeyAuthenticationOptions(ctx.actor, { intent: "unlock" });
    if (!opts2.ok) throw new Error(opts2.reason);
    expect(await authenticatePasskey(ctx.actor, { challengeId: opts2.challengeId, response: auth.authenticate(opts2.options.challenge, { userVerified: false }) as never })).toEqual({
      ok: false,
      reason: "passkey_failed",
    });
  });

  it("a passkey without PRF unlocks but can't open the wallet; removing one needs the lock and alerts", async () => {
    const ctx = await walletUser();
    const auth = new SoftAuthenticator("beryl.example", ORIGIN);
    const opts = await passkeyRegistrationOptions(ctx.actor);
    if (!opts.ok) throw new Error(opts.reason);
    expect(await registerPasskey(ctx.actor, { challengeId: opts.challengeId, response: auth.register(opts.options.challenge) as never, slot: null })).toMatchObject({
      ok: true,
      passkey: { canOpenWallet: false },
    });
    const a = await passkeyAuthenticationOptions(ctx.actor, { intent: "show_phrase" });
    if (!a.ok) throw new Error(a.reason);
    expect(await authenticatePasskey(ctx.actor, { challengeId: a.challengeId, response: auth.authenticate(a.options.challenge) as never })).toEqual({ ok: false, reason: "no_slot" });

    const row = await BeryvaPasskey.findOne({ credentialId: auth.id }).lean();
    await lockSession(ctx.userId, ctx.sessionId);
    expect(await removePasskey(ctx.actor, row!._id.toString())).toEqual({ ok: false, reason: "locked" });
    await ctx.browser.tryPin("482913");
    expect(await removePasskey(ctx.actor, row!._id.toString())).toEqual({ ok: true });
    expect((await listNotifications(ctx.userId, {})).items[0]).toMatchObject({ detail: "passkey_removed" });
  });
});

describe("assets", () => {
  it("ETH, USDC, SOL and BTC with addresses and balances, unlocked only; one network down doesn't hide the others", async () => {
    const { userId, sessionId, actor, browser } = await walletUser();
    setChainReaderForTests({
      nativeBalance: async () => 1_500_000_000_000_000_000n,
      tokenBalance: async () => 25_000_000n,
      isValidSignature: async () => false,
    });
    setMultichainReaderForTests({
      solBalance: async () => 2_000_000_000n,
      btcBalance: async () => {
        throw new NetworkUnavailableError("bitcoin");
      },
    });
    const result = await walletAssets(actor);
    if (!result.ok) throw new Error(result.reason);
    const byKey = Object.fromEntries(result.assets.map((a) => [a.key, a]));
    expect(byKey.ETH).toMatchObject({ address: browser.wallet.addresses.evm, formatted: "1.5", network: "Ethereum Sepolia (test network)" });
    expect(byKey.USDC).toMatchObject({ address: browser.wallet.addresses.evm, formatted: "25" });
    expect(byKey.SOL).toMatchObject({ address: browser.wallet.addresses.sol, formatted: "2", explorerUrl: expect.stringContaining("cluster=devnet") });
    expect(byKey.BTC).toMatchObject({ address: browser.wallet.addresses.btc, ok: false, error: "Couldn't reach Bitcoin signet. Try again in a minute." });
    expect(byKey.BTC!.explorerUrl).toContain("mempool.space/signet");

    await lockSession(userId, sessionId);
    expect(await walletAssets(actor)).toEqual({ ok: false, reason: "locked" });
    void ChainUnavailableError;
  });
});

describe("routes", () => {
  const req = (url: string, body?: unknown) =>
    new NextRequest(url, body === undefined ? { method: "GET" } : { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

  it("BERYVA_ENABLED off: every key route answers 404", async () => {
    vi.stubEnv("BERYVA_ENABLED", "false");
    const res = await statusRoute(req(`${ORIGIN}/api/beryva/keys/status`));
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { code: "beryva_disabled" } });
  });

  it("validates bodies strictly, and the linked wallets (I-3) need the lock once there's an in-app wallet", async () => {
    const { userId, sessionId } = await walletUser();
    vi.mocked(getCurrentSession).mockResolvedValue({ userId, sessionId } as never);
    const bad = await pinRoute(req(`${ORIGIN}/api/beryva/keys/pin`, { deviceId: "nope", extra: 1 }));
    expect(bad.status).toBe(400);
    expect((await linkedListRoute(req(`${ORIGIN}/api/beryva/wallets`))).status).toBe(200);
    await lockSession(userId, sessionId);
    const locked = await linkedListRoute(req(`${ORIGIN}/api/beryva/wallets`));
    expect(locked.status).toBe(423);
    expect(await locked.json()).toMatchObject({ error: { code: "locked" } });
    const status = await statusRoute(req(`${ORIGIN}/api/beryva/keys/status`));
    expect((await status.json()).status).toMatchObject({ hasWallet: true, unlocked: false, addresses: null });
    void Types;
  });
});
