import { deleteDevice, getDevice, putDevice, type DeviceRecord } from "@/lib/beryva/keys/device-store";
import { deriveWallet, lockProofKeyFromEntropy } from "@/lib/beryva/keys/derive";
import { entropyToWords, newEntropy, wordsToEntropy } from "@/lib/beryva/keys/phrase";
import { deviceSlotKey, gateInput, gateSlotKey, openSlot, passkeySlotKey, sealSlot, slotAad, stretchPin, type SealedSlot } from "@/lib/beryva/keys/slots";
import { btcChangeFromEntropy, signCreatorSol, signName, signP2pSol, signSend } from "@/lib/beryva/keys/sign";
import { oprfBlind, oprfFinalize } from "@/lib/beryva/oprf";
import { signLockProof } from "@/lib/beryva/lock-proof";
import { fromB64u, toB64u, utf8, wipe } from "@/lib/beryva/keys/bytes";
import type { KeyRequest, KeyResponse } from "@/lib/beryva/keys/worker-protocol";

/**
 * Phase I-4: the Beryva key worker (docs/beryva-key-design.md section 9).
 * Every operation on the phrase, the device keys and the slots runs here,
 * in its own thread. The page asks for an operation and gets back public
 * values (addresses, a blinded PIN, a slot, a signature). The only
 * message that returns the words is "wallet.words", used by the setup and
 * "show phrase" pages.
 *
 * The opened entropy is held in memory only between the steps of one flow
 * (at most 3 minutes) and overwritten with zeros on "wipe", on timeout and
 * after each flow.
 */
interface WorkerScope {
  postMessage(message: KeyResponse): void;
  addEventListener(type: "message", listener: (event: MessageEvent<{ id: number; req: KeyRequest }>) => void): void;
}
const scope = self as unknown as WorkerScope;

/** An opened wallet is held this long at most. Setup and restore get longer: writing 12 words down takes time. */
const HOLD_MS = 3 * 60 * 1000;
const SETUP_HOLD_MS = 15 * 60 * 1000;
let held: Uint8Array | null = null;
let holdTimer: ReturnType<typeof setTimeout> | null = null;
let pinState: { input: Uint8Array; blind: bigint } | null = null;
/** Phase I-5: the passkey gate's blinding, between asking the server and opening or sealing the gate slot. */
let gateState: { input: Uint8Array; blind: bigint } | null = null;

function hold(entropy: Uint8Array, ms = HOLD_MS) {
  wipeAll();
  held = entropy;
  holdTimer = setTimeout(wipeAll, ms);
}

function wipeAll() {
  wipe(held, pinState?.input, gateState?.input);
  held = null;
  pinState = null;
  gateState = null;
  if (holdTimer) clearTimeout(holdTimer);
  holdTimer = null;
}

function needHeld(): Uint8Array {
  if (!held) throw new Error("The wallet isn't open. Start again.");
  return held;
}

const recordKey = (userId: string, staged?: boolean) => (staged ? `${userId}:staged` : userId);

async function needDevice(userId: string, staged?: boolean): Promise<DeviceRecord> {
  const record = await getDevice(recordKey(userId, staged));
  if (!record) throw new Error("This device isn't set up for your BitKorra wallet.");
  return record;
}

async function handle(req: KeyRequest): Promise<unknown> {
  switch (req.op) {
    case "device.info": {
      const r = await getDevice(recordKey(req.userId, req.staged));
      return r
        ? { deviceId: r.deviceId, signingPublicKey: r.signingPublicKey, hasPinSlot: Boolean(r.pinSlot), hasGateSlot: Boolean(r.gateSlot), lockProofPublicKey: r.lockProofPublicKey }
        : null;
    }
    case "device.create": {
      const hmacKey = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256", length: 256 }, false, ["sign"]);
      const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
      const spki = new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey));
      const record: DeviceRecord = {
        key: recordKey(req.userId, true),
        userId: req.userId,
        deviceId: crypto.randomUUID(),
        hmacKey,
        signKey: pair.privateKey,
        signingPublicKey: toB64u(spki),
        lockProofPublicKey: null,
        pinSlot: null,
        createdAt: Date.now(),
      };
      await putDevice(record);
      return { deviceId: record.deviceId, signingPublicKey: record.signingPublicKey };
    }
    case "device.commit": {
      const staged = await needDevice(req.userId, true);
      const previous = await getDevice(recordKey(req.userId));
      await putDevice({ ...staged, key: recordKey(req.userId) });
      await deleteDevice(recordKey(req.userId, true));
      return { previousDeviceId: previous && previous.deviceId !== staged.deviceId ? previous.deviceId : null };
    }
    case "device.discard":
      await deleteDevice(recordKey(req.userId, true));
      return null;
    case "device.forget":
      await deleteDevice(recordKey(req.userId));
      await deleteDevice(recordKey(req.userId, true));
      return null;
    case "device.sign": {
      const r = await needDevice(req.userId, req.staged);
      const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, r.signKey, utf8(req.message)));
      return { signature: toB64u(sig) };
    }
    case "wallet.create": {
      const entropy = newEntropy();
      hold(entropy, SETUP_HOLD_MS);
      return { words: entropyToWords(entropy), ...deriveWallet(entropy) };
    }
    case "wallet.restore": {
      const check = wordsToEntropy(req.words);
      if (!check.ok) return { ok: false, reason: check.reason, word: check.word ?? null };
      hold(check.entropy, SETUP_HOLD_MS);
      return { ok: true, ...deriveWallet(check.entropy) };
    }
    case "wallet.words":
      return { words: entropyToWords(needHeld()) };
    case "wallet.public":
      return deriveWallet(needHeld());
    case "pin.blind": {
      const r = await needDevice(req.userId, req.staged);
      const input = await stretchPin(req.pin, req.userId, r.deviceId);
      const b = oprfBlind(input);
      if (pinState) wipe(pinState.input);
      pinState = { input, blind: b.blind };
      return { blinded: toB64u(b.blindedElement) };
    }
    case "pin.seal": {
      const entropy = needHeld();
      if (!pinState) throw new Error("Enter the PIN again.");
      const r = await needDevice(req.userId, req.staged);
      const y = oprfFinalize(pinState.input, pinState.blind, fromB64u(req.evaluated));
      const key = await deviceSlotKey(r.hmacKey, y);
      wipe(y, pinState.input);
      pinState = null;
      const lockProofPublicKey = deriveWallet(entropy).lockProofPublicKey;
      const pinSlot = await sealSlot(key, entropy, slotAad({ userId: req.userId, lockProofPublicKey, kind: "device", id: r.deviceId }));
      await putDevice({ ...r, pinSlot, lockProofPublicKey });
      return { ok: true };
    }
    case "pin.open": {
      if (!pinState) throw new Error("Enter the PIN again.");
      const r = await needDevice(req.userId);
      const y = oprfFinalize(pinState.input, pinState.blind, fromB64u(req.evaluated));
      const key = await deviceSlotKey(r.hmacKey, y);
      wipe(y, pinState.input);
      pinState = null;
      if (!r.pinSlot || !r.lockProofPublicKey) return { ok: false };
      const entropy = await openSlot(key, r.pinSlot, slotAad({ userId: req.userId, lockProofPublicKey: r.lockProofPublicKey, kind: "device", id: r.deviceId }));
      if (!entropy) return { ok: false };
      hold(entropy);
      return { ok: true };
    }
    case "proof.sign": {
      const { privateKey } = lockProofKeyFromEntropy(needHeld());
      const signature = signLockProof(privateKey, req.message);
      wipe(privateKey);
      return { signature };
    }
    case "passkey.seal": {
      const entropy = needHeld();
      const key = await passkeySlotKey(req.prf);
      wipe(req.prf);
      const lockProofPublicKey = deriveWallet(entropy).lockProofPublicKey;
      return { slot: await sealSlot(key, entropy, slotAad({ userId: req.userId, lockProofPublicKey, kind: "passkey", id: req.credentialId })) };
    }
    case "passkey.open": {
      const key = await passkeySlotKey(req.prf);
      wipe(req.prf);
      const entropy = await openSlot(key, req.slot as SealedSlot, slotAad({ userId: req.userId, lockProofPublicKey: req.lockProofPublicKey, kind: "passkey", id: req.credentialId }));
      if (!entropy) return { ok: false };
      hold(entropy);
      return { ok: true };
    }
    // Phase I-5: sign one send (the worker checks it against what was reviewed and approved), then forget the wallet.
    case "tx.sign": {
      try {
        // Phase W-1: a Beryl Names action is checked against its name intent.
        if (req.req.expect.kind === "name") return await signName(needHeld(), req.req);
        // Phase W-2: creator actions on Solana are read back first; on Sepolia signSend checks them.
        if (req.req.expect.kind === "creator" && req.req.asset === "SOL") return await signCreatorSol(needHeld(), req.req);
        // Phase I-8: P2P escrow steps on Solana are read back first too.
        if (req.req.expect.kind === "p2p" && req.req.asset === "SOL") return await signP2pSol(needHeld(), req.req);
        return signSend(needHeld(), req.req);
      } finally {
        wipeAll();
      }
    }
    case "wallet.btcChange":
      return { address: btcChangeFromEntropy(needHeld()) };
    case "gate.blind": {
      const r = await needDevice(req.userId);
      const input = gateInput(req.userId, r.deviceId);
      const b = oprfBlind(input);
      if (gateState) wipe(gateState.input);
      gateState = { input, blind: b.blind };
      return { blinded: toB64u(b.blindedElement) };
    }
    case "gate.seal": {
      const entropy = needHeld();
      if (!gateState) throw new Error("Start again.");
      const r = await needDevice(req.userId);
      const y = oprfFinalize(gateState.input, gateState.blind, fromB64u(req.evaluated));
      const key = await gateSlotKey(r.hmacKey, y);
      wipe(y, gateState.input);
      gateState = null;
      const lockProofPublicKey = deriveWallet(entropy).lockProofPublicKey;
      const gateSlot = await sealSlot(key, entropy, slotAad({ userId: req.userId, lockProofPublicKey, kind: "gate", id: r.deviceId }));
      await putDevice({ ...r, gateSlot });
      return { ok: true };
    }
    case "gate.open": {
      if (!gateState) throw new Error("Start again.");
      const r = await needDevice(req.userId);
      const y = oprfFinalize(gateState.input, gateState.blind, fromB64u(req.evaluated));
      const key = await gateSlotKey(r.hmacKey, y);
      wipe(y, gateState.input);
      gateState = null;
      if (!r.gateSlot || !r.lockProofPublicKey) return { ok: false };
      const entropy = await openSlot(key, r.gateSlot, slotAad({ userId: req.userId, lockProofPublicKey: r.lockProofPublicKey, kind: "gate", id: r.deviceId }));
      if (!entropy) return { ok: false };
      hold(entropy);
      return { ok: true };
    }
    case "wipe":
      wipeAll();
      return null;
  }
}

scope.addEventListener("message", (event) => {
  const { id, req } = event.data ?? {};
  if (typeof id !== "number" || !req) return;
  handle(req).then(
    (result) => scope.postMessage({ id, ok: true, result } satisfies KeyResponse),
    (err: unknown) => scope.postMessage({ id, ok: false, error: err instanceof Error ? err.message : "That didn't work. Try again." } satisfies KeyResponse)
  );
});
