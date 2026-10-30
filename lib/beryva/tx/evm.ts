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
import { swapContracts, type SwapAsset } from "@/lib/beryva/swap-config";
import { describeSwapCall } from "@/lib/beryva/tx/swap";
import { isCreatorCallTarget } from "@/lib/beryva/creator/evm";
import { isEscrowCallTarget } from "@/lib/beryva/p2p/evm";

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

interface EvmBase {
  /** The most the network fee can be: gas limit × max fee per gas. */
  maxFee: bigint;
  nonce: number;
}

/**
 * Phase I-6: besides transfers, the two Beryva Swap steps. Every kind keeps
 * `asset`, `to` and `amount`: for an approval, the spender (the router) and
 * the allowance; for a swap, the router and the amount going in.
 */
export type EvmDescription =
  | (EvmBase & { kind: "transfer"; asset: "ETH" | "USDC"; to: string; amount: bigint })
  | (EvmBase & { kind: "approve"; asset: "USDC"; to: string; amount: bigint })
  | (EvmBase & { kind: "swap"; asset: SwapAsset; to: string; amount: bigint; output: SwapAsset; minOut: bigint; recipient: string; deadline: number })
  /**
   * Phase W-2: a call to BerylTips or BerylPaidPosts, or a USDC approval for
   * one of them. Only the raw call is described here; the key worker and the
   * server compare it byte for byte with the reviewed intent (sameCreatorCall).
   */
  | (EvmBase & { kind: "creator"; asset: "ETH" | "USDC"; to: string; amount: bigint; call: { to: string; data: Hex; value: bigint } })
  /** Phase I-8: a call to BerylEscrow, or a USDC approval for it; compared with the reviewed intent (sameEscrowCall). */
  | (EvmBase & { kind: "p2p"; asset: "ETH" | "USDC"; to: string; amount: bigint; call: { to: string; data: Hex; value: bigint } });

/**
 * What an unsigned transaction does, read from its bytes. Throws when it's
 * anything other than a plain Sepolia ETH transfer, a USDC transfer(), or
 * (phase I-6) a Beryva Swap approval or swap, or (phase W-2) a creator call.
 */
export function describeEvm(unsigned: Hex): EvmDescription {
  const tx = parseTransaction(unsigned);
  if (tx.type !== "eip1559") throw new Error("Not an EIP-1559 transaction.");
  if (tx.chainId !== SEPOLIA_CHAIN_ID) throw new Error("Not a Sepolia transaction.");
  if ("r" in tx && tx.r) throw new Error("Already signed.");
  if (tx.accessList && tx.accessList.length > 0) throw new Error("Unexpected access list.");
  if (!tx.to || tx.gas === undefined || tx.maxFeePerGas === undefined || tx.nonce === undefined) throw new Error("Incomplete transaction.");
  const maxFee = tx.gas * tx.maxFeePerGas;
  const base = { maxFee, nonce: tx.nonce };
  const swap = swapContracts();
  // Phase I-8: the P2P escrow (and USDC approvals for it).
  if (isEscrowCallTarget(tx.to, tx.data)) {
    const value = tx.value ?? 0n;
    return { ...base, kind: "p2p", asset: value > 0n ? "ETH" : "USDC", to: getAddress(tx.to), amount: value, call: { to: getAddress(tx.to), data: tx.data ?? "0x", value } };
  }
  // Phase W-2: the creator contracts (and USDC approvals for them).
  if (isCreatorCallTarget(tx.to, tx.data)) {
    const value = tx.value ?? 0n;
    return { ...base, kind: "creator", asset: value > 0n ? "ETH" : "USDC", to: getAddress(tx.to), amount: value, call: { to: getAddress(tx.to), data: tx.data ?? "0x", value } };
  }
  if (getAddress(tx.to) === usdcAddress()) {
    if ((tx.value ?? 0n) !== 0n || !tx.data) throw new Error("Unexpected USDC call.");
    const call = decodeFunctionData({ abi: erc20Abi, data: tx.data });
    if (call.functionName === "approve" && swap) {
      const d = describeSwapCall({ to: tx.to, data: tx.data, value: 0n });
      if (d.kind !== "approve") throw new Error("Unexpected USDC call.");
      return { ...base, kind: "approve", asset: "USDC", to: d.spender, amount: d.amount };
    }
    if (call.functionName !== "transfer") throw new Error("Only USDC transfers are allowed.");
    const [to, amount] = call.args as [string, bigint];
    return { ...base, kind: "transfer", asset: "USDC", to: getAddress(to), amount };
  }
  if (swap && getAddress(tx.to) === getAddress(swap.router)) {
    const d = describeSwapCall({ to: tx.to, data: tx.data, value: tx.value ?? 0n });
    if (d.kind !== "swap") throw new Error("Unexpected router call.");
    return { ...base, kind: "swap", asset: d.from, to: getAddress(swap.router), amount: d.amountIn, output: d.to, minOut: d.minOut, recipient: d.recipient, deadline: d.deadline };
  }
  if (tx.data && tx.data !== "0x") throw new Error("ETH sends carry no data.");
  return { ...base, kind: "transfer", asset: "ETH", to: getAddress(tx.to), amount: tx.value ?? 0n };
}

/** Phase I-6: an unsigned EIP-1559 transaction for any call (a swap step), with the given gas and fees. */
export function buildEvmCall(p: { call: { to: string; data: Hex; value: bigint }; nonce: number; gas: bigint; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }): TransactionSerializableEIP1559 {
  return {
    type: "eip1559",
    chainId: SEPOLIA_CHAIN_ID,
    nonce: p.nonce,
    gas: p.gas,
    maxFeePerGas: p.maxFeePerGas,
    maxPriorityFeePerGas: p.maxPriorityFeePerGas,
    to: getAddress(p.call.to),
    value: p.call.value,
    data: p.call.data,
  };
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
