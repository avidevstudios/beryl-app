import { HDKey } from "@scure/bip32";
import { secp256k1 } from "@noble/curves/secp256k1";
import { ed25519 } from "@noble/curves/ed25519";
import { Transaction, TEST_NETWORK, p2wpkh } from "@scure/btc-signer";
import { getAddressDecoder } from "@solana/kit";
import { DERIVATION_PATHS, seedFromEntropy } from "@/lib/beryva/keys/derive";
import { slip10Ed25519 } from "@/lib/beryva/keys/slip10";
import { fromB64, fromHex, toHex, wipe } from "@/lib/beryva/keys/bytes";
import { describeEvm, evmIntentHash, serializeSignedEvm } from "@/lib/beryva/tx/evm";
import { describeSol, decodeSolMessage, solIntentHash, solWireTransaction } from "@/lib/beryva/tx/sol";
import { describeBtc } from "@/lib/beryva/tx/btc";
import { checkNameMessage, type NameIntent } from "@/lib/beryva/names/tx";
import { checkTipsMessage, signerOf, type TipsIntent } from "@/lib/beryva/creator/solana";
import { evmSignerOf, sameCreatorCall, type EvmCreatorIntent } from "@/lib/beryva/creator/evm";
import { checkEscrowMessage, escrowSignerOf, type EscrowIntent } from "@/lib/beryva/p2p/solana";
import { evmEscrowSignerOf, sameEscrowCall, type EvmEscrowIntent } from "@/lib/beryva/p2p/evm";
import type { WalletAssetKey } from "@/lib/beryva/networks";
import { bytesToHex, type Hex } from "viem";
import { publicKeyToAddress } from "viem/accounts";

/**
 * Phase I-5: signing a send, inside the key worker only
 * (docs/beryva-key-design.md 6.3 step 4). The worker reads the unsigned
 * transaction itself, checks it pays exactly the recipient and amount the
 * page showed and that its hash is the one the lock check approved, then
 * derives only the key it needs, signs, and wipes the seed and the key.
 */
export interface SignRequest {
  asset: WalletAssetKey;
  /** EVM: unsigned hex. SOL: message base64url. BTC: PSBT base64. */
  payload: string;
  intentHash: string;
  /**
   * What the confirm page showed: the recipient and the amount in base units.
   * Phase I-6: `kind` (default "transfer"); for an approval `to` is the spender
   * (the router) and `amount` the allowance; for a swap `to` is the router,
   * `amount` the input and `minOut` the least it may pay out.
   */
  expect: { to: string; amount: string; kind?: "transfer" | "approve" | "swap" | "name" | "creator" | "p2p"; minOut?: string; name?: NameIntent; creator?: CreatorIntent; p2p?: P2pIntent };
}

/** Phase W-2: a creator action (tip, purchase, paid-post registration or change) on either chain. */
export type CreatorIntent = { chain: "solana"; intent: TipsIntent } | { chain: "sepolia"; intent: EvmCreatorIntent };

/** Phase I-8: a P2P escrow step on either chain. */
export type P2pIntent = { chain: "solana"; intent: EscrowIntent } | { chain: "sepolia"; intent: EvmEscrowIntent };

export interface SignResult {
  /** EVM: signed hex. SOL: base64 wire transaction. BTC: raw hex. */
  signed: string;
}

export class SignRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SignRefusedError";
  }
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function refuseUnless(ok: boolean, message = "This transaction doesn't match what you reviewed. Nothing was signed.") {
  if (!ok) throw new SignRefusedError(message);
}

/** The wallet's own Bitcoin addresses: receive 0 and change 0. */
export function btcOwnAddresses(seed: Uint8Array): { receive: string; change: string } {
  const root = HDKey.fromMasterSeed(seed);
  const r = root.derive(DERIVATION_PATHS.btcReceive(0));
  const c = root.derive(DERIVATION_PATHS.btcChange(0));
  const out = { receive: p2wpkh(r.publicKey!, TEST_NETWORK).address!, change: p2wpkh(c.publicKey!, TEST_NETWORK).address! };
  r.wipePrivateData();
  c.wipePrivateData();
  return out;
}

export function btcChangeFromEntropy(entropy: Uint8Array): string {
  const seed = seedFromEntropy(entropy);
  try {
    return btcOwnAddresses(seed).change;
  } finally {
    wipe(seed);
  }
}

export function signSend(entropy: Uint8Array, req: SignRequest): SignResult {
  const seed = seedFromEntropy(entropy);
  try {
    if (req.asset === "ETH" || req.asset === "USDC") return signEvm(seed, req);
    if (req.expect.kind === "name") throw new SignRefusedError("A name action is signed with signName.");
    if (req.expect.kind === "creator") throw new SignRefusedError("A Solana creator action is signed with signCreatorSol.");
    if (req.expect.kind === "p2p") throw new SignRefusedError("A Solana escrow step is signed with signP2pSol.");
    if (req.asset === "SOL") return signSol(seed, req);
    return signBtc(seed, req);
  } finally {
    wipe(seed);
  }
}

/** A swap's deadline must be in the future, and not far off (the server sets it minutes ahead). */
const MAX_DEADLINE_AHEAD_SECONDS = 24 * 60 * 60;

function signEvm(seed: Uint8Array, req: SignRequest): SignResult {
  const unsigned = req.payload as Hex;
  const d = describeEvm(unsigned);
  if (req.expect.kind === "creator") return signEvmCreator(seed, req, unsigned, d);
  if (req.expect.kind === "p2p") return signEvmP2p(seed, req, unsigned, d);
  refuseUnless(d.kind === (req.expect.kind ?? "transfer"));
  refuseUnless(d.asset === req.asset && same(d.to, req.expect.to) && d.amount.toString() === req.expect.amount);
  if (d.kind === "swap") {
    refuseUnless(d.minOut.toString() === req.expect.minOut);
    const now = Math.floor(Date.now() / 1000);
    refuseUnless(d.deadline > now && d.deadline < now + MAX_DEADLINE_AHEAD_SECONDS, "This swap's deadline isn't right. Nothing was signed.");
  }
  const hash = evmIntentHash(unsigned);
  refuseUnless(hash === req.intentHash, "This transaction changed after your lock check. Nothing was signed.");
  const node = HDKey.fromMasterSeed(seed).derive(DERIVATION_PATHS.evm);
  const priv = node.privateKey!.slice();
  node.wipePrivateData();
  try {
    // Phase I-6: a swap pays out to this wallet and nowhere else.
    if (d.kind === "swap") refuseUnless(same(d.recipient, publicKeyToAddress(bytesToHex(secp256k1.getPublicKey(priv, false)))), "This swap doesn't pay out to your wallet. Nothing was signed.");
    const sig = secp256k1.sign(fromHex(hash), priv, { lowS: true });
    return { signed: serializeSignedEvm(unsigned, { r: sig.r, s: sig.s, recovery: sig.recovery }) };
  } finally {
    wipe(priv);
  }
}

/**
 * Phase W-2: a tip, purchase or paid-post change on Sepolia (or the USDC
 * approval before one). The transaction must be exactly the reviewed
 * intent's call (same contract, bytes and ETH) from this wallet.
 */
function signEvmCreator(seed: Uint8Array, req: SignRequest, unsigned: Hex, d: ReturnType<typeof describeEvm>): SignResult {
  const c = req.expect.creator;
  refuseUnless(c?.chain === "sepolia" && d.kind === "creator");
  const intent = (c as { chain: "sepolia"; intent: EvmCreatorIntent }).intent;
  refuseUnless(d.kind === "creator" && sameCreatorCall(d.call, intent));
  refuseUnless(evmIntentHash(unsigned) === req.intentHash, "This transaction changed after your lock check. Nothing was signed.");
  const node = HDKey.fromMasterSeed(seed).derive(DERIVATION_PATHS.evm);
  const priv = node.privateKey!.slice();
  node.wipePrivateData();
  try {
    refuseUnless(same(evmSignerOf(intent), publicKeyToAddress(bytesToHex(secp256k1.getPublicKey(priv, false)))), "This isn't from your wallet. Nothing was signed.");
    const sig = secp256k1.sign(fromHex(req.intentHash), priv, { lowS: true });
    return { signed: serializeSignedEvm(unsigned, { r: sig.r, s: sig.s, recovery: sig.recovery }) };
  } finally {
    wipe(priv);
  }
}

/**
 * Phase I-8: a P2P escrow step on Sepolia (or the USDC approval before funding).
 * Exactly the reviewed intent's call, from this wallet.
 */
function signEvmP2p(seed: Uint8Array, req: SignRequest, unsigned: Hex, d: ReturnType<typeof describeEvm>): SignResult {
  const p = req.expect.p2p;
  refuseUnless(p?.chain === "sepolia" && d.kind === "p2p");
  const intent = (p as { chain: "sepolia"; intent: EvmEscrowIntent }).intent;
  refuseUnless(d.kind === "p2p" && sameEscrowCall(d.call, intent));
  refuseUnless(evmIntentHash(unsigned) === req.intentHash, "This transaction changed after your lock check. Nothing was signed.");
  const node = HDKey.fromMasterSeed(seed).derive(DERIVATION_PATHS.evm);
  const priv = node.privateKey!.slice();
  node.wipePrivateData();
  try {
    refuseUnless(same(evmEscrowSignerOf(intent), publicKeyToAddress(bytesToHex(secp256k1.getPublicKey(priv, false)))), "This isn't from your wallet. Nothing was signed.");
    const sig = secp256k1.sign(fromHex(req.intentHash), priv, { lowS: true });
    return { signed: serializeSignedEvm(unsigned, { r: sig.r, s: sig.s, recovery: sig.recovery }) };
  } finally {
    wipe(priv);
  }
}

function signSol(seed: Uint8Array, req: SignRequest): SignResult {
  const message = decodeSolMessage(req.payload);
  const d = describeSol(message);
  refuseUnless(d.to === req.expect.to && d.lamports.toString() === req.expect.amount);
  refuseUnless(solIntentHash(message) === req.intentHash, "This transaction changed after your lock check. Nothing was signed.");
  const priv = slip10Ed25519(seed, DERIVATION_PATHS.sol);
  try {
    const own = getAddressDecoder().decode(ed25519.getPublicKey(priv));
    refuseUnless(own === d.from, "This transaction isn't from your wallet. Nothing was signed.");
    const signature = ed25519.sign(message, priv);
    return { signed: solWireTransaction(message, signature) };
  } finally {
    wipe(priv);
  }
}

/**
 * Phase W-1: a Beryl Names action (claim, records, primary, transfer,
 * release) from the in-app Solana wallet. The worker reads the message
 * back and checks it is exactly the reviewed action, for that name, from
 * this wallet, before it signs.
 */
export async function signName(entropy: Uint8Array, req: SignRequest): Promise<SignResult> {
  const intent = req.expect.name;
  refuseUnless(req.asset === "SOL" && req.expect.kind === "name" && Boolean(intent));
  const message = decodeSolMessage(req.payload);
  const seed = seedFromEntropy(entropy);
  const priv = slip10Ed25519(seed, DERIVATION_PATHS.sol);
  wipe(seed);
  try {
    const own = getAddressDecoder().decode(ed25519.getPublicKey(priv));
    refuseUnless(own === intent!.owner, "This name isn't held by your wallet. Nothing was signed.");
    const check = await checkNameMessage(message, intent!);
    if (!check.ok) throw new SignRefusedError(check.message);
    refuseUnless(solIntentHash(message) === req.intentHash, "This transaction changed after your lock check. Nothing was signed.");
    return { signed: solWireTransaction(message, ed25519.sign(message, priv)) };
  } finally {
    wipe(priv);
  }
}

/**
 * Phase W-2: a tip, purchase or paid-post change on Solana devnet. The
 * worker reads the message back (lib/beryva/creator/solana.ts
 * checkTipsMessage) and signs only the reviewed instructions, from this wallet.
 */
export async function signCreatorSol(entropy: Uint8Array, req: SignRequest): Promise<SignResult> {
  const c = req.expect.creator;
  refuseUnless(req.asset === "SOL" && req.expect.kind === "creator" && c?.chain === "solana");
  const intent = (c as { chain: "solana"; intent: TipsIntent }).intent;
  const message = decodeSolMessage(req.payload);
  const seed = seedFromEntropy(entropy);
  const priv = slip10Ed25519(seed, DERIVATION_PATHS.sol);
  wipe(seed);
  try {
    const own = getAddressDecoder().decode(ed25519.getPublicKey(priv));
    refuseUnless(own === signerOf(intent), "This isn't from your wallet. Nothing was signed.");
    const check = await checkTipsMessage(message, intent);
    if (!check.ok) throw new SignRefusedError(check.message);
    refuseUnless(solIntentHash(message) === req.intentHash, "This transaction changed after your lock check. Nothing was signed.");
    return { signed: solWireTransaction(message, ed25519.sign(message, priv)) };
  } finally {
    wipe(priv);
  }
}

/** Phase I-8: a P2P escrow step on Solana devnet, read back (checkEscrowMessage) before it's signed. */
export async function signP2pSol(entropy: Uint8Array, req: SignRequest): Promise<SignResult> {
  const p = req.expect.p2p;
  refuseUnless(req.asset === "SOL" && req.expect.kind === "p2p" && p?.chain === "solana");
  const intent = (p as { chain: "solana"; intent: EscrowIntent }).intent;
  const message = decodeSolMessage(req.payload);
  const seed = seedFromEntropy(entropy);
  const priv = slip10Ed25519(seed, DERIVATION_PATHS.sol);
  wipe(seed);
  try {
    const own = getAddressDecoder().decode(ed25519.getPublicKey(priv));
    refuseUnless(own === escrowSignerOf(intent), "This isn't from your wallet. Nothing was signed.");
    const check = await checkEscrowMessage(message, intent);
    if (!check.ok) throw new SignRefusedError(check.message);
    refuseUnless(solIntentHash(message) === req.intentHash, "This transaction changed after your lock check. Nothing was signed.");
    return { signed: solWireTransaction(message, ed25519.sign(message, priv)) };
  } finally {
    wipe(priv);
  }
}

function signBtc(seed: Uint8Array, req: SignRequest): SignResult {
  const own = btcOwnAddresses(seed);
  const d = describeBtc(req.payload, [own.receive, own.change]);
  refuseUnless(same(d.to, req.expect.to) && d.amount.toString() === req.expect.amount);
  refuseUnless(d.txid === req.intentHash, "This transaction changed after your lock check. Nothing was signed.");
  const root = HDKey.fromMasterSeed(seed);
  const keys = [root.derive(DERIVATION_PATHS.btcReceive(0)), root.derive(DERIVATION_PATHS.btcChange(0))];
  const tx = Transaction.fromPSBT(fromB64(req.payload));
  try {
    for (let i = 0; i < tx.inputsLength; i++) {
      const script = (tx.getInput(i).witnessUtxo as { script: Uint8Array }).script;
      const key = keys.find((k) => toHex(p2wpkh(k.publicKey!, TEST_NETWORK).script) === toHex(script));
      refuseUnless(Boolean(key), "This transaction spends coins that aren't yours. Nothing was signed.");
      tx.signIdx(key!.privateKey!, i);
    }
    tx.finalize();
    refuseUnless(tx.id === req.intentHash, "This transaction changed after your lock check. Nothing was signed.");
    return { signed: tx.hex };
  } finally {
    for (const k of keys) k.wipePrivateData();
  }
}
