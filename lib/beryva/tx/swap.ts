import { decodeEventLog, decodeFunctionData, encodeFunctionData, erc20Abi, getAddress, parseAbi, type Hex } from "viem";
import { swapContracts, type SwapAsset } from "@/lib/beryva/swap-config";
import { walletAsset } from "@/lib/beryva/networks";

/**
 * Phase I-6: the two kinds of Beryva Swap transaction, built by the server
 * and read back by the confirm page and the key worker:
 *
 * - approve: USDC's approve(router, amount), for exactly the swap's amount
 *   (never an unlimited allowance).
 * - swap: the router's swapExactETHForTokens (ETH in, value = amount) or
 *   swapExactTokensForETH (USDC in), path [WETH, USDC] or [USDC, WETH],
 *   paying out to the wallet itself, with a minimum out and a deadline.
 *
 * Anything else sent to the router or to USDC is refused by describeSwapCall.
 */
export const ROUTER_ABI = parseAbi([
  "function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)",
  "function swapExactTokensForETH(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline) returns (uint256[] amounts)",
]);

export const PAIR_ABI = parseAbi([
  "function getReserves() view returns (uint112 reserve0, uint112 reserve1)",
  "function token0() view returns (address)",
  "event Swap(address indexed sender, uint256 amount0In, uint256 amount1In, uint256 amount0Out, uint256 amount1Out, address indexed to)",
]);

export interface EvmCall {
  to: `0x${string}`;
  data: Hex;
  value: bigint;
}

const usdc = () => getAddress(walletAsset("USDC")!.tokenAddress!);

function contracts() {
  const c = swapContracts();
  if (!c) throw new Error("BitKorra Swap isn't deployed.");
  return c;
}

export function swapPath(from: SwapAsset): [`0x${string}`, `0x${string}`] {
  const c = contracts();
  return from === "ETH" ? [getAddress(c.weth), usdc()] : [usdc(), getAddress(c.weth)];
}

export function buildApproveCall(amount: bigint): EvmCall {
  return { to: usdc(), value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [getAddress(contracts().router), amount] }) };
}

export function buildSwapCall(p: { from: SwapAsset; amountIn: bigint; minOut: bigint; recipient: string; deadline: number }): EvmCall {
  const router = getAddress(contracts().router);
  const path = swapPath(p.from);
  const to = getAddress(p.recipient);
  const deadline = BigInt(p.deadline);
  if (p.from === "ETH") {
    return { to: router, value: p.amountIn, data: encodeFunctionData({ abi: ROUTER_ABI, functionName: "swapExactETHForTokens", args: [p.minOut, path, to, deadline] }) };
  }
  return { to: router, value: 0n, data: encodeFunctionData({ abi: ROUTER_ABI, functionName: "swapExactTokensForETH", args: [p.amountIn, p.minOut, path, to, deadline] }) };
}

export type SwapCallDescription =
  | { kind: "approve"; spender: string; amount: bigint }
  | { kind: "swap"; from: SwapAsset; to: SwapAsset; amountIn: bigint; minOut: bigint; recipient: string; deadline: number };

/**
 * What a call to the router or to USDC does. Throws for anything that isn't
 * one of the two shapes above, exactly (the right router, the right path,
 * the right value).
 */
export function describeSwapCall(call: { to: string; data: Hex | undefined; value: bigint }): SwapCallDescription {
  const c = contracts();
  const target = getAddress(call.to);
  if (!call.data || call.data === "0x") throw new Error("No call data.");
  if (target === usdc()) {
    if (call.value !== 0n) throw new Error("USDC calls carry no ETH.");
    const d = decodeFunctionData({ abi: erc20Abi, data: call.data });
    if (d.functionName !== "approve") throw new Error("Only approve() is a swap step.");
    const [spender, amount] = d.args as [string, bigint];
    if (getAddress(spender) !== getAddress(c.router)) throw new Error("That approval isn't for BitKorra Swap.");
    return { kind: "approve", spender: getAddress(spender), amount };
  }
  if (target !== getAddress(c.router)) throw new Error("Not BitKorra Swap.");
  const d = decodeFunctionData({ abi: ROUTER_ABI, data: call.data });
  if (d.functionName === "swapExactETHForTokens") {
    const [minOut, path, recipient, deadline] = d.args as [bigint, readonly string[], string, bigint];
    if (!samePath(path, swapPath("ETH"))) throw new Error("Unexpected swap path.");
    if (call.value <= 0n) throw new Error("No ETH to swap.");
    return { kind: "swap", from: "ETH", to: "USDC", amountIn: call.value, minOut, recipient: getAddress(recipient), deadline: Number(deadline) };
  }
  const [amountIn, minOut, path, recipient, deadline] = d.args as [bigint, bigint, readonly string[], string, bigint];
  if (!samePath(path, swapPath("USDC"))) throw new Error("Unexpected swap path.");
  if (call.value !== 0n) throw new Error("USDC swaps carry no ETH.");
  return { kind: "swap", from: "USDC", to: "ETH", amountIn, minOut, recipient: getAddress(recipient), deadline: Number(deadline) };
}

function samePath(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => getAddress(x) === getAddress(b[i]!));
}

/** The amount the pool paid out, from the pool's Swap event in a receipt (null if it isn't there). */
export function swapOutFromLogs(logs: { address: string; topics: Hex[]; data: Hex }[]): bigint | null {
  const pair = getAddress(contracts().pair);
  for (const log of logs) {
    if (getAddress(log.address) !== pair || log.topics.length === 0) continue;
    try {
      const ev = decodeEventLog({ abi: PAIR_ABI, data: log.data, topics: log.topics as [Hex, ...Hex[]] });
      if (ev.eventName === "Swap") return ev.args.amount0Out > 0n ? ev.args.amount0Out : ev.args.amount1Out;
    } catch {
      // Another event of the pool (Sync, Transfer).
    }
  }
  return null;
}
