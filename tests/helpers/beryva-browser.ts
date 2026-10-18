import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import { User } from "@/models/User";
import { Session } from "@/models/Misc";
import { openBeryva } from "@/server/beryva/account.service";
import { completeSetup, createChallenge, evaluatePin, registerDevice, submitProof, type KeyActor, type PinIntent } from "@/server/beryva/lock/lock.service";
import { deriveWallet, lockProofKeyFromEntropy } from "@/lib/beryva/keys/derive";
import { deviceSlotKey, gateInput, gateSlotKey, openSlot, sealSlot, slotAad, type SealedSlot } from "@/lib/beryva/keys/slots";
import { oprfBlind, oprfFinalize } from "@/lib/beryva/oprf";
import { deviceMessage, lockProofMessage, sendProofMessage, signLockProof, type ProofPurpose } from "@/lib/beryva/lock-proof";
import { buf, fromB64u, toB64u, utf8 } from "@/lib/beryva/keys/bytes";

/**
 * Phase I-5 tests: a browser that does what the key worker does (device
 * keys D and E, the OPRF, the PIN and gate slots, lock proofs), so the
 * server's send and lock code can be driven end to end. The PIN goes
 * straight into the OPRF (Argon2id is tested on its own in I-4).
 */
let n = 0;

export async function makeUser(prefix = "send") {
  n += 1;
  const user = await User.create({ email: `${prefix}${n}-${Date.now()}@example.test`, name: `${prefix} user ${n}`, username: `${prefix}${n}${Math.floor(Date.now() % 100000)}` });
  await openBeryva(user._id);
  return user;
}

export async function makeSession(userId: string) {
  return (await Session.create({ userId, refreshTokenHash: "x", deviceName: "Chrome on Windows", browser: "Chrome", os: "Windows" }))._id.toString();
}

export const actorFor = (userId: string, sessionId: string): KeyActor => ({ userId, sessionId, context: { sessionId, device: "Chrome on Windows", ip: "203.0.113.9" } });

export class TestBrowser {
  deviceId = randomUUID();
  hmacKey!: CryptoKey;
  signKey!: CryptoKey;
  spki = "";
  slot: SealedSlot | null = null;
  gateSlot: SealedSlot | null = null;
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
  async sign(message: string) {
    return toB64u(new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, this.signKey, buf(utf8(message)))));
  }
  get wallet() {
    return deriveWallet(this.entropy);
  }
  proof(purpose: ProofPurpose, challengeId: string, challenge: string, entropy = this.entropy) {
    const { privateKey } = lockProofKeyFromEntropy(entropy);
    return signLockProof(privateKey, lockProofMessage({ purpose, userId: this.actor.userId, challengeId, challenge }));
  }
  aad(kind: "device" | "gate" = "device") {
    return slotAad({ userId: this.actor.userId, lockProofPublicKey: this.wallet.lockProofPublicKey, kind, id: this.deviceId });
  }
  async evaluate(pin: string, intent: PinIntent, sendId?: string) {
    const ch = await createChallenge(this.actor, "pin", { deviceId: this.deviceId });
    const input = utf8(pin);
    const b = oprfBlind(input);
    const blinded = toB64u(b.blindedElement);
    const msg = deviceMessage({ purpose: "pin", userId: this.actor.userId, deviceId: this.deviceId, challengeId: ch.challengeId, challenge: ch.challenge, payload: `${intent}|${blinded}` });
    const result = await evaluatePin(this.actor, { deviceId: this.deviceId, challengeId: ch.challengeId, blinded, intent, signature: await this.sign(msg), sendId });
    return { result, input, blind: b.blind };
  }
  /** Creates the wallet on this browser with PIN `pin` (setup, PIN, server records). */
  async setup(pin = "482913") {
    const ch = await createChallenge(this.actor, "device");
    const msg = deviceMessage({ purpose: "device", userId: this.actor.userId, deviceId: this.deviceId, challengeId: ch.challengeId, challenge: ch.challenge, payload: this.spki });
    expect(await registerDevice(this.actor, { mode: "setup", deviceId: this.deviceId, signingPublicKey: this.spki, challengeId: ch.challengeId, deviceSignature: await this.sign(msg) })).toMatchObject({ ok: true });
    const { result, input, blind } = await this.evaluate(pin, "new_pin");
    if (!result.ok) throw new Error(`new_pin refused: ${result.reason}`);
    const key = await deviceSlotKey(this.hmacKey, oprfFinalize(input, blind, fromB64u(result.evaluated)));
    this.slot = await sealSlot(key, this.entropy, this.aad());
    const sch = await createChallenge(this.actor, "setup", { deviceId: this.deviceId });
    const w = this.wallet;
    const a = w.addresses;
    const smsg = deviceMessage({ purpose: "setup", userId: this.actor.userId, deviceId: this.deviceId, challengeId: sch.challengeId, challenge: sch.challenge, payload: `${w.lockProofPublicKey}|${a.evm}|${a.sol}|${a.btc}` });
    const done = await completeSetup(this.actor, {
      deviceId: this.deviceId,
      challengeId: sch.challengeId,
      lockProofPublicKey: w.lockProofPublicKey,
      lockProof: this.proof("setup", sch.challengeId, sch.challenge),
      deviceSignature: await this.sign(smsg),
      addresses: a,
    });
    expect(done).toEqual({ ok: true, replaced: false });
    return this;
  }
  /**
   * The PIN step of the confirm page: evaluate (intent "send"), open the
   * slot, prove with the send's transaction hash. Returns the proof result.
   */
  async confirmWithPin(pin: string, sendId: string, intentHash: string, opts: { proofHash?: string } = {}) {
    const { result, input, blind } = await this.evaluate(pin, "send", sendId);
    if (!result.ok) return result;
    const key = await deviceSlotKey(this.hmacKey, oprfFinalize(input, blind, fromB64u(result.evaluated)));
    const opened = this.slot ? await openSlot(key, this.slot, this.aad()) : null;
    if (!opened) return { ok: false as const, reason: "wrong_pin" as const };
    const { privateKey } = lockProofKeyFromEntropy(opened);
    const signature = signLockProof(
      privateKey,
      sendProofMessage({ userId: this.actor.userId, challengeId: result.proofChallengeId, challenge: result.proofChallenge, intentHash: opts.proofHash ?? intentHash })
    );
    return submitProof(this.actor, { challengeId: result.proofChallengeId, signature });
  }
  /** Gate: the OPRF input blinded, and the slot sealed / opened with the server's answer. */
  gateBlind() {
    const b = oprfBlind(gateInput(this.actor.userId, this.deviceId));
    return { blinded: toB64u(b.blindedElement), blind: b.blind, input: gateInput(this.actor.userId, this.deviceId) };
  }
  async gateSeal(evaluated: string, b: { blind: bigint; input: Uint8Array }) {
    const key = await gateSlotKey(this.hmacKey, oprfFinalize(b.input, b.blind, fromB64u(evaluated)));
    this.gateSlot = await sealSlot(key, this.entropy, this.aad("gate"));
  }
  async gateOpen(evaluated: string, b: { blind: bigint; input: Uint8Array }) {
    const key = await gateSlotKey(this.hmacKey, oprfFinalize(b.input, b.blind, fromB64u(evaluated)));
    return this.gateSlot ? openSlot(key, this.gateSlot, this.aad("gate")) : null;
  }
}

export async function walletUser(entropy: Uint8Array, pin = "482913") {
  const user = await makeUser();
  const userId = user._id.toString();
  const sessionId = await makeSession(userId);
  const actor = actorFor(userId, sessionId);
  const browser = await (await new TestBrowser(actor, entropy).init()).setup(pin);
  return { user, userId, sessionId, actor, browser };
}
