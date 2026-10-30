import { decodeEventLog, encodeAbiParameters, encodeFunctionData, erc20Abi, getAddress, keccak256, parseAbi, type Hex } from "viem";
import { SEPOLIA_ESCROW } from "@/lib/beryva/p2p/config";
import { walletAsset } from "@/lib/beryva/networks";

/**
 * Phase I-8: BerylEscrow on Sepolia (contracts/src/BerylEscrow.sol). Every
 * call is built from an intent and checked by building it again and
 * comparing byte for byte (sameEscrowCall), like W-2's creator calls.
 */
export const ESCROW_ABI = parseAbi([
  "function fundEth(bytes32 orderId, address buyer, uint64 deadline) payable returns (bytes32 key)",
  "function fundToken(bytes32 orderId, address buyer, uint256 amount, uint64 deadline) returns (bytes32 key)",
  "function markPaid(bytes32 key)",
  "function openDispute(bytes32 key)",
  "function release(bytes32 key)",
  "function refund(bytes32 key)",
  "function cancel(bytes32 key)",
  "function resolve(bytes32 key, bool toBuyer)",
  "function withdraw(address asset)",
  "function keyOf(address seller, bytes32 orderId) pure returns (bytes32)",
  "function escrows(bytes32 key) view returns (address seller, address buyer, address token, uint64 deadline, uint16 feeBps, uint8 state, uint256 amount)",
  "function feeBps() view returns (uint16)",
  "function arbiter() view returns (address)",
  "function owed(address asset, address who) view returns (uint256)",
  "event EscrowFunded(bytes32 indexed key, bytes32 orderId, address indexed seller, address indexed buyer, address token, uint256 amount, uint16 feeBps, uint64 deadline)",
  "event MarkedPaid(bytes32 indexed key)",
  "event DisputeOpened(bytes32 indexed key, address indexed by)",
  "event EscrowSettled(bytes32 indexed key, uint8 outcome, address indexed by, uint256 toBuyer, uint256 toSeller, uint256 fee)",
  "event PaymentDeferred(address indexed to, address token, uint256 amount)",
]);

export const escrowContract = () => getAddress(SEPOLIA_ESCROW.address);
const usdc = () => getAddress(walletAsset("USDC")!.tokenAddress!);

/** BerylEscrow.keyOf: keccak256(abi.encode(seller, orderId)). */
export function evmEscrowKey(seller: string, orderId: Hex): Hex {
  return keccak256(encodeAbiParameters([{ type: "address" }, { type: "bytes32" }], [getAddress(seller), orderId]));
}

/** BerylEscrow.State values. */
export const EVM_STATES = ["none", "funded", "paid", "disputed", "released", "refunded", "cancelled", "resolved_buyer", "resolved_seller"] as const;

export type EvmEscrowIntent =
  | { action: "approve"; seller: string; amount: string }
  | { action: "fund"; asset: "ETH" | "USDC"; seller: string; buyer: string; orderId: Hex; amount: string; deadline: number }
  | { action: "mark_paid" | "dispute" | "release" | "refund" | "cancel"; signer: string; key: Hex }
  | { action: "resolve"; signer: string; key: Hex; toBuyer: boolean };

export interface EvmCall {
  to: `0x${string}`;
  data: Hex;
  value: bigint;
}

export const evmEscrowSignerOf = (i: EvmEscrowIntent) => (i.action === "approve" || i.action === "fund" ? i.seller : i.signer);

export function buildEscrowCall(i: EvmEscrowIntent): EvmCall {
  const to = escrowContract();
  switch (i.action) {
    case "approve":
      return { to: usdc(), value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [to, BigInt(i.amount)] }) };
    case "fund":
      return i.asset === "ETH"
        ? { to, value: BigInt(i.amount), data: encodeFunctionData({ abi: ESCROW_ABI, functionName: "fundEth", args: [i.orderId, getAddress(i.buyer), BigInt(i.deadline)] }) }
        : { to, value: 0n, data: encodeFunctionData({ abi: ESCROW_ABI, functionName: "fundToken", args: [i.orderId, getAddress(i.buyer), BigInt(i.amount), BigInt(i.deadline)] }) };
    case "mark_paid":
      return { to, value: 0n, data: encodeFunctionData({ abi: ESCROW_ABI, functionName: "markPaid", args: [i.key] }) };
    case "dispute":
      return { to, value: 0n, data: encodeFunctionData({ abi: ESCROW_ABI, functionName: "openDispute", args: [i.key] }) };
    case "release":
    case "refund":
    case "cancel":
      return { to, value: 0n, data: encodeFunctionData({ abi: ESCROW_ABI, functionName: i.action, args: [i.key] }) };
    case "resolve":
      return { to, value: 0n, data: encodeFunctionData({ abi: ESCROW_ABI, functionName: "resolve", args: [i.key, i.toBuyer] }) };
  }
}

export function sameEscrowCall(call: { to: string | null | undefined; data: Hex | undefined; value: bigint | undefined }, i: EvmEscrowIntent): boolean {
  const want = buildEscrowCall(i);
  if (!call.to || getAddress(call.to) !== want.to) return false;
  return (call.data ?? "0x").toLowerCase() === want.data.toLowerCase() && (call.value ?? 0n) === want.value;
}

/** A call to the escrow, or a USDC approval for it. */
export function isEscrowCallTarget(to: string, data: Hex | undefined): boolean {
  const target = getAddress(to);
  if (target === escrowContract()) return true;
  if (target !== usdc() || !data || data.length < 74 || data.slice(0, 10).toLowerCase() !== "0x095ea7b3") return false;
  return getAddress(`0x${data.slice(34, 74)}`) === escrowContract();
}

export type EvmEscrowOutcome = "released" | "refunded" | "cancelled" | "resolved_buyer" | "resolved_seller";

export type EvmEscrowEvent =
  | { name: "EscrowFunded"; key: Hex; orderId: Hex; seller: string; buyer: string; token: string; amount: bigint; feeBps: number; deadline: number }
  | { name: "MarkedPaid"; key: Hex }
  | { name: "DisputeOpened"; key: Hex; by: string }
  | { name: "EscrowSettled"; key: Hex; outcome: EvmEscrowOutcome; by: string; toBuyer: bigint; toSeller: bigint; fee: bigint }
  | { name: "PaymentDeferred"; to: string; token: string; amount: bigint };

export function decodeEscrowLog(log: { address: string; topics: Hex[]; data: Hex }): EvmEscrowEvent | null {
  if (getAddress(log.address) !== escrowContract() || log.topics.length === 0) return null;
  try {
    const d = decodeEventLog({ abi: ESCROW_ABI, topics: log.topics as [Hex, ...Hex[]], data: log.data });
    const a = d.args as Record<string, unknown>;
    switch (d.eventName) {
      case "EscrowFunded":
        return { name: d.eventName, key: a.key as Hex, orderId: a.orderId as Hex, seller: getAddress(a.seller as string), buyer: getAddress(a.buyer as string), token: getAddress(a.token as string), amount: a.amount as bigint, feeBps: Number(a.feeBps), deadline: Number(a.deadline) };
      case "MarkedPaid":
        return { name: d.eventName, key: a.key as Hex };
      case "DisputeOpened":
        return { name: d.eventName, key: a.key as Hex, by: getAddress(a.by as string) };
      case "EscrowSettled":
        return { name: d.eventName, key: a.key as Hex, outcome: EVM_STATES[Number(a.outcome)] as EvmEscrowOutcome, by: getAddress(a.by as string), toBuyer: a.toBuyer as bigint, toSeller: a.toSeller as bigint, fee: a.fee as bigint };
      case "PaymentDeferred":
        return { name: d.eventName, to: getAddress(a.to as string), token: getAddress(a.token as string), amount: a.amount as bigint };
      default:
        return null;
    }
  } catch {
    return null;
  }
}
