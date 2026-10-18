import {
  AccountRole,
  address,
  appendTransactionMessageInstructions,
  blockhash,
  compileTransactionMessage,
  createTransactionMessage,
  getBase58Decoder,
  getBase58Encoder,
  getCompiledTransactionMessageDecoder,
  getCompiledTransactionMessageEncoder,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { ed25519 } from "@noble/curves/ed25519";
import { sha256 } from "@noble/hashes/sha2";
import { concatBytes, fromB64, fromB64u, toB64, toB64u, toHex } from "@/lib/beryva/keys/bytes";
import { SOL_COMPUTE_UNIT_LIMIT, SOL_SIGNATURE_FEE } from "@/lib/beryva/send-config";

/**
 * Phase I-5: SOL sends on Solana devnet. A legacy transaction with one
 * System Program transfer and, when the network is busy, two Compute
 * Budget instructions (unit limit and unit price: the priority fee).
 * Built by hand from the published instruction layouts (no extra
 * library): transfer = u32 2 + u64 lamports; setComputeUnitLimit = u8 2 +
 * u32; setComputeUnitPrice = u8 3 + u64 micro-lamports.
 *
 * The approval hash is SHA-256 of the message bytes, which are exactly
 * what the key signs.
 */
const SYSTEM_PROGRAM = "11111111111111111111111111111111";
const COMPUTE_BUDGET_PROGRAM = "ComputeBudget111111111111111111111111111111";

export interface SolSendParams {
  from: string;
  to: string;
  lamports: bigint;
  blockhash: string;
  lastValidBlockHeight: bigint;
  /** Priority fee price in micro-lamports per compute unit; 0 = none. */
  microLamportsPerUnit: bigint;
}

/** @solana/kit returns its own read-only byte type; copy it into a plain Uint8Array. */
const plain = (bytes: unknown): Uint8Array => new Uint8Array(bytes as Uint8Array);

function le(bytes: number, value: bigint): Uint8Array {
  const out = new Uint8Array(bytes);
  let v = value;
  for (let i = 0; i < bytes; i++) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

function readLe(bytes: Uint8Array, offset: number, length: number): bigint {
  let v = 0n;
  for (let i = length - 1; i >= 0; i--) v = (v << 8n) | BigInt(bytes[offset + i]!);
  return v;
}

/** The message bytes (what gets signed). */
export function buildSolMessage(p: SolSendParams): Uint8Array {
  const instructions = [];
  if (p.microLamportsPerUnit > 0n) {
    instructions.push(
      { programAddress: address(COMPUTE_BUDGET_PROGRAM), data: concatBytes(Uint8Array.of(2), le(4, BigInt(SOL_COMPUTE_UNIT_LIMIT))) },
      { programAddress: address(COMPUTE_BUDGET_PROGRAM), data: concatBytes(Uint8Array.of(3), le(8, p.microLamportsPerUnit)) }
    );
  }
  instructions.push({
    programAddress: address(SYSTEM_PROGRAM),
    accounts: [
      { address: address(p.from), role: AccountRole.WRITABLE_SIGNER },
      { address: address(p.to), role: AccountRole.WRITABLE },
    ],
    data: concatBytes(le(4, 2n), le(8, p.lamports)),
  });
  const withPayer = setTransactionMessageFeePayer(address(p.from), createTransactionMessage({ version: "legacy" }));
  const withLifetime = setTransactionMessageLifetimeUsingBlockhash({ blockhash: blockhash(p.blockhash), lastValidBlockHeight: p.lastValidBlockHeight }, withPayer);
  const full = appendTransactionMessageInstructions(instructions, withLifetime);
  return plain(getCompiledTransactionMessageEncoder().encode(compileTransactionMessage(full)));
}

export const encodeSolMessage = (bytes: Uint8Array) => toB64u(bytes);
export const decodeSolMessage = (text: string) => fromB64u(text);

export function solIntentHash(message: Uint8Array): string {
  return toHex(sha256(message));
}

/** The priority fee in lamports: price × units, rounded up. */
export function solPriorityFee(microLamportsPerUnit: bigint, units = BigInt(SOL_COMPUTE_UNIT_LIMIT)): bigint {
  return (microLamportsPerUnit * units + 999_999n) / 1_000_000n;
}

export interface SolDescription {
  from: string;
  to: string;
  lamports: bigint;
  /** Signature fee plus any priority fee. */
  fee: bigint;
  blockhash: string;
}

/**
 * What a message does, read from its bytes. Throws for anything but one
 * transfer from the fee payer, optionally with a compute budget.
 */
export function describeSol(message: Uint8Array): SolDescription {
  const m = getCompiledTransactionMessageDecoder().decode(message);
  if (m.version !== "legacy") throw new Error("Not a legacy transaction.");
  if (m.header.numSignerAccounts !== 1) throw new Error("Only the sender may sign.");
  const accounts = m.staticAccounts as string[];
  const from = accounts[0]!;
  let transfer: { to: string; lamports: bigint } | null = null;
  let price = 0n;
  let limit: bigint | null = null;
  for (const ix of m.instructions) {
    const program = accounts[ix.programAddressIndex];
    const data = ix.data ? plain(ix.data) : new Uint8Array();
    if (program === COMPUTE_BUDGET_PROGRAM) {
      if ((ix.accountIndices ?? []).length !== 0) throw new Error("Unexpected compute budget accounts.");
      if (data[0] === 2 && data.length === 5) limit = readLe(data, 1, 4);
      else if (data[0] === 3 && data.length === 9) price = readLe(data, 1, 8);
      else throw new Error("Unexpected compute budget instruction.");
    } else if (program === SYSTEM_PROGRAM) {
      if (transfer) throw new Error("Only one transfer is allowed.");
      const idx = ix.accountIndices ?? [];
      if (data.length !== 12 || readLe(data, 0, 4) !== 2n || idx.length !== 2 || idx[0] !== 0) throw new Error("Only a plain transfer is allowed.");
      transfer = { to: accounts[idx[1]!]!, lamports: readLe(data, 4, 8) };
    } else {
      throw new Error("Unexpected program.");
    }
  }
  if (!transfer) throw new Error("No transfer.");
  const units = limit ?? (price > 0n ? 200_000n : 0n);
  return { from, to: transfer.to, lamports: transfer.lamports, fee: SOL_SIGNATURE_FEE + solPriorityFee(price, units), blockhash: m.lifetimeToken };
}

/** The wire transaction: one signature, then the message. Base64 for sendTransaction. */
export function solWireTransaction(message: Uint8Array, signature: Uint8Array): string {
  return toB64(concatBytes(Uint8Array.of(1), signature, message));
}

export const solSignatureId = (signature: Uint8Array) => getBase58Decoder().decode(signature);

export type SolSignedCheck = { ok: true; signature: string; wire: string } | { ok: false; reason: "malformed" | "changed" | "wrong_signer" };

/** The server's check: the approved message, signed by the wallet's key. `signed` is the base64 wire transaction. */
export function checkSignedSol(signed: string, message: Uint8Array, from: string): SolSignedCheck {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(signed) || signed.length > 2_000) return { ok: false, reason: "malformed" };
  let bytes: Uint8Array;
  try {
    bytes = fromB64(signed);
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (bytes.length !== 1 + 64 + message.length || bytes[0] !== 1) return { ok: false, reason: "malformed" };
  const sig = bytes.slice(1, 65);
  const body = bytes.slice(65);
  if (toHex(body) !== toHex(message)) return { ok: false, reason: "changed" };
  let ok = false;
  try {
    ok = ed25519.verify(sig, body, plain(getBase58Encoder().encode(from)));
  } catch {
    ok = false;
  }
  if (!ok) return { ok: false, reason: "wrong_signer" };
  return { ok: true, signature: solSignatureId(sig), wire: signed };
}
