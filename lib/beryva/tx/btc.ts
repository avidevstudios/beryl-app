import { Address, OutScript, TEST_NETWORK, Transaction, selectUTXO } from "@scure/btc-signer";
import { sha256 } from "@noble/hashes/sha2";
import { fromB64, toB64, toHex } from "@/lib/beryva/keys/bytes";
import { BTC_DUST_SATS } from "@/lib/beryva/send-config";

/**
 * Phase I-5: BTC sends on Bitcoin signet. Native SegWit (P2WPKH) inputs
 * from the wallet's receive and change addresses, one output to the
 * recipient and, when it's worth keeping, one change output back to the
 * wallet's change address (BIP-84 m/84'/1'/0'/1/0).
 *
 * The server picks the coins (@scure/btc-signer's selectUTXO) and builds
 * an unsigned PSBT; the key worker signs it. The approval hash is the
 * transaction id: for SegWit it leaves out the signatures, so it's the
 * same before and after signing, and any change to inputs, outputs or
 * amounts changes it.
 */
export interface BtcUtxo {
  txid: string;
  vout: number;
  /** Satoshis. */
  value: bigint;
  /** Which of the wallet's addresses holds it. */
  address: string;
}

export type BtcBuild =
  | { ok: true; psbt: string; txid: string; amount: bigint; fee: bigint; change: bigint; vsize: number; inputs: { txid: string; vout: number }[] }
  | { ok: false; reason: "insufficient"; available: bigint; fee: bigint }
  | { ok: false; reason: "dust" };

const scriptFor = (address: string) => OutScript.encode(Address(TEST_NETWORK).decode(address));

export function addressFromScript(script: Uint8Array): string | null {
  try {
    return Address(TEST_NETWORK).encode(OutScript.decode(script));
  } catch {
    return null;
  }
}

/** Weight units: version, counts, locktime (40) + SegWit marker and flag (2). */
const OVERHEAD_WU = 42;
/** A P2WPKH input: 41 bytes outside the witness, and a witness of at most 108 bytes. */
const P2WPKH_INPUT_WU = 41 * 4 + 108;

function outputWu(address: string): number {
  return (8 + 1 + scriptFor(address).length) * 4;
}

/** Virtual size of a send of all `inputCount` coins to one address (no change). */
export function sweepVsize(inputCount: number, to: string): number {
  return Math.ceil((OVERHEAD_WU + P2WPKH_INPUT_WU * inputCount + outputWu(to)) / 4);
}

export function txidOf(tx: Transaction): string {
  // Double SHA-256 of the transaction without witnesses, byte-reversed.
  return toHex(sha256(sha256(tx.toBytes(false, false))).reverse());
}

/**
 * Builds the unsigned transaction. `amount` "max" sends everything minus
 * the fee (no change). `feeRate` is satoshis per virtual byte.
 */
export function buildBtcSend(p: { utxos: BtcUtxo[]; to: string; amount: bigint | "max"; feeRate: number; changeAddress: string }): BtcBuild {
  const rate = BigInt(Math.max(1, Math.ceil(p.feeRate)));
  const coins = p.utxos.map((u) => ({ txid: u.txid, index: u.vout, witnessUtxo: { script: scriptFor(u.address), amount: u.value } }));
  const available = p.utxos.reduce((sum, u) => sum + u.value, 0n);

  if (p.amount === "max") {
    if (coins.length === 0) return { ok: false, reason: "insufficient", available, fee: 0n };
    const vsize = sweepVsize(coins.length, p.to);
    const fee = BigInt(vsize) * rate;
    const amount = available - fee;
    if (amount < BTC_DUST_SATS) return { ok: false, reason: "insufficient", available, fee };
    const tx = new Transaction({ allowUnknownOutputs: false });
    for (const c of coins) tx.addInput({ txid: c.txid, index: c.index, witnessUtxo: c.witnessUtxo });
    tx.addOutputAddress(p.to, amount, TEST_NETWORK);
    return {
      ok: true,
      psbt: toB64(tx.toPSBT()),
      txid: txidOf(tx),
      amount,
      fee,
      change: 0n,
      vsize,
      inputs: p.utxos.map((u) => ({ txid: u.txid, vout: u.vout })),
    };
  }

  if (p.amount < BTC_DUST_SATS) return { ok: false, reason: "dust" };
  const selected = selectUTXO(coins, [{ address: p.to, amount: p.amount }], "default", {
    changeAddress: p.changeAddress,
    feePerByte: rate,
    bip69: true,
    createTx: true,
    network: TEST_NETWORK,
    // Typed as a number, but compared with output amounts (bigint) inside the library.
    dust: BTC_DUST_SATS as unknown as number,
  });
  if (!selected || !selected.tx) {
    const fee = BigInt(sweepVsize(Math.max(coins.length, 1), p.to) + 31) * rate;
    return { ok: false, reason: "insufficient", available, fee };
  }
  const tx = selected.tx;
  const inputs: { txid: string; vout: number }[] = [];
  for (let i = 0; i < tx.inputsLength; i++) {
    const input = tx.getInput(i);
    inputs.push({ txid: toHex(input.txid!), vout: input.index! });
  }
  let change = 0n;
  for (let i = 0; i < tx.outputsLength; i++) {
    const out = tx.getOutput(i);
    if (addressFromScript(out.script!) === p.changeAddress) change += out.amount!;
  }
  return {
    ok: true,
    psbt: toB64(tx.toPSBT()),
    txid: txidOf(tx),
    amount: p.amount,
    fee: selected.fee ?? 0n,
    change,
    vsize: Math.ceil(selected.weight / 4),
    inputs,
  };
}

export interface BtcDescription {
  to: string;
  amount: bigint;
  fee: bigint;
  change: bigint;
  txid: string;
}

/**
 * What an unsigned PSBT does. `own` are the wallet's addresses: every
 * input must spend one of them, and every output but one (the recipient)
 * must go back to one of them. Throws otherwise.
 */
export function describeBtc(psbt: string, own: string[]): BtcDescription {
  const tx = Transaction.fromPSBT(fromB64(psbt));
  const mine = new Set(own.map((a) => a.toLowerCase()));
  let totalIn = 0n;
  for (let i = 0; i < tx.inputsLength; i++) {
    const input = tx.getInput(i);
    const w = input.witnessUtxo as { script: Uint8Array; amount: bigint } | undefined;
    if (!w) throw new Error("Input without its amount.");
    const from = addressFromScript(w.script);
    if (!from || !mine.has(from.toLowerCase())) throw new Error("Input from another wallet.");
    totalIn += w.amount;
  }
  let recipient: { to: string; amount: bigint } | null = null;
  let change = 0n;
  let totalOut = 0n;
  for (let i = 0; i < tx.outputsLength; i++) {
    const out = tx.getOutput(i);
    const to = out.script ? addressFromScript(out.script) : null;
    if (!to || out.amount === undefined) throw new Error("Unknown output.");
    totalOut += out.amount;
    if (mine.has(to.toLowerCase())) change += out.amount;
    else if (recipient) throw new Error("More than one recipient.");
    else recipient = { to, amount: out.amount };
  }
  if (!recipient) throw new Error("No recipient.");
  if (totalOut > totalIn) throw new Error("Outputs exceed inputs.");
  return { to: recipient.to, amount: recipient.amount, fee: totalIn - totalOut, change, txid: txidOf(tx) };
}

export type BtcSignedCheck = { ok: true; txid: string } | { ok: false; reason: "malformed" | "changed" | "wrong_signer" };

/** The server's check: a fully signed transaction whose id is the approved one. */
export function checkSignedBtc(hex: string, txid: string): BtcSignedCheck {
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length > 200_000 || hex.length % 2 !== 0) return { ok: false, reason: "malformed" };
  let tx: Transaction;
  try {
    tx = Transaction.fromRaw(Uint8Array.from(hex.match(/../g)!.map((h) => parseInt(h, 16))), { allowUnknownOutputs: false });
  } catch {
    return { ok: false, reason: "malformed" };
  }
  for (let i = 0; i < tx.inputsLength; i++) {
    if (!tx.getInput(i).finalScriptWitness?.length) return { ok: false, reason: "wrong_signer" };
  }
  if (tx.id !== txid) return { ok: false, reason: "changed" };
  return { ok: true, txid };
}
