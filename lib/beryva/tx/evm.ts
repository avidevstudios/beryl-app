import {
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  keccak256,
  parseTransaction,
  recoverTransactionAddress,
  serializeTransaction,
  type Hex,
  type TransactionSerializableEIP1559,
} from "viem";
import { SEPOLIA_CHAIN_ID } from "@/lib/beryva/chains";
import { walletAsset } from "@/lib/beryva/networks";

/**
 * Phase I-5: ETH and USDC sends on Sepolia as EIP-1559 (type 2)
 * transactions. Shared by the server (builds the unsigned transaction,
 * checks the signed one), the confirm page (shows what will be signed) and
 * the key worker (signs it).
 *
 * The approval hash is keccak256 of the unsigned serialization: exactly
 * the hash the key signs. Any change to the transaction changes it.
 */
export interface EvmSendParams {
  asset: "ETH" | "USDC";
  from: string;
  to: string;
  amount: bigint;
  nonce: number;
  gas: bigint;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
}

const usdcAddress = () => getAddress(walletAsset("USDC")!.tokenAddress!);

export function buildEvmTransaction(p: EvmSendParams): TransactionSerializableEIP1559 {
  const to = getAddress(p.to);
  const base = {
    type: "eip1559" as const,
    chainId: SEPOLIA_CHAIN_ID,
    nonce: p.nonce,
    gas: p.gas,
    maxFeePerGas: p.maxFeePerGas,
    maxPriorityFeePerGas: p.maxPriorityFeePerGas,
  };
  if (p.asset === "ETH") return { ...base, to, value: p.amount };
  return { ...base, to: usdcAddress(), value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, p.amount] }) };
}

export function serializeUnsignedEvm(tx: TransactionSerializableEIP1559): Hex {
  return serializeTransaction(tx);
}

export function evmIntentHash(unsigned: Hex): string {
  return keccak256(unsigned).slice(2);
}

export interface EvmDescription {
  asset: "ETH" | "USDC";
  to: string;
  amount: bigint;
  /** The most the network fee can be: gas limit × max fee per gas. */
  maxFee: bigint;
  nonce: number;
}

/**
 * What an unsigned transaction does, read from its bytes. Throws when it's
 * anything other than a plain Sepolia ETH transfer or a USDC transfer().
 */
export function describeEvm(unsigned: Hex): EvmDescription {
  const tx = parseTransaction(unsigned);
  if (tx.type !== "eip1559") throw new Error("Not an EIP-1559 transaction.");
  if (tx.chainId !== SEPOLIA_CHAIN_ID) throw new Error("Not a Sepolia transaction.");
  if ("r" in tx && tx.r) throw new Error("Already signed.");
  if (tx.accessList && tx.accessList.length > 0) throw new Error("Unexpected access list.");
  if (!tx.to || tx.gas === undefined || tx.maxFeePerGas === undefined || tx.nonce === undefined) throw new Error("Incomplete transaction.");
  const maxFee = tx.gas * tx.maxFeePerGas;
  if (getAddress(tx.to) === usdcAddress()) {
    if ((tx.value ?? 0n) !== 0n || !tx.data) throw new Error("Unexpected USDC call.");
    const call = decodeFunctionData({ abi: erc20Abi, data: tx.data });
    if (call.functionName !== "transfer") throw new Error("Only USDC transfers are allowed.");
    const [to, amount] = call.args as [string, bigint];
    return { asset: "USDC", to: getAddress(to), amount, maxFee, nonce: tx.nonce };
  }
  if (tx.data && tx.data !== "0x") throw new Error("ETH sends carry no data.");
  return { asset: "ETH", to: getAddress(tx.to), amount: tx.value ?? 0n, maxFee, nonce: tx.nonce };
}

/** Joins a signature (from the key worker) to the unsigned transaction. */
export function serializeSignedEvm(unsigned: Hex, sig: { r: bigint; s: bigint; recovery: number }): Hex {
  const tx = parseTransaction(unsigned) as TransactionSerializableEIP1559;
  const hex = (n: bigint) => `0x${n.toString(16).padStart(64, "0")}` as Hex;
  return serializeTransaction(tx, { r: hex(sig.r), s: hex(sig.s), yParity: sig.recovery });
}

export type EvmSignedCheck = { ok: true; hash: string } | { ok: false; reason: "malformed" | "changed" | "wrong_signer" };

/**
 * The server's check of a signed transaction before relaying it: it must
 * be exactly the approved unsigned transaction, signed by the wallet's key.
 */
export async function checkSignedEvm(signed: string, unsigned: Hex, from: string): Promise<EvmSignedCheck> {
  if (!/^0x02[0-9a-f]+$/i.test(signed) || signed.length > 2_000) return { ok: false, reason: "malformed" };
  let parsed;
  try {
    parsed = parseTransaction(signed as Hex);
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (parsed.type !== "eip1559" || parsed.r === undefined || parsed.s === undefined || parsed.yParity === undefined) return { ok: false, reason: "malformed" };
  const { r: _r, s: _s, v: _v, yParity: _y, ...rest } = parsed as TransactionSerializableEIP1559 & { r?: Hex; s?: Hex; v?: bigint; yParity?: number };
  if (serializeTransaction(rest as TransactionSerializableEIP1559) !== unsigned) return { ok: false, reason: "changed" };
  let signer: string;
  try {
    signer = await recoverTransactionAddress({ serializedTransaction: signed as Hex & `0x02${string}` });
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (signer.toLowerCase() !== from.toLowerCase()) return { ok: false, reason: "wrong_signer" };
  return { ok: true, hash: keccak256(signed as Hex) };
}
