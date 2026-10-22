import { POOL_FEE_BPS } from "@/lib/beryva/swap-config";

/**
 * Phase I-6: Beryva Swap's quote maths, the same formulas as
 * contracts/src/BeryvaLibrary.sol (integers only, every division rounding
 * down, which favours the pool). tests/beryva/swap-amm.test.ts checks them
 * against the vectors the Foundry tests check the contract with.
 */
export class AmmError extends Error {}

/** The most a swap of `amountIn` can take out, after the 0.3% fee. */
export function getAmountOut(amountIn: bigint, reserveIn: bigint, reserveOut: bigint): bigint {
  if (amountIn <= 0n) throw new AmmError("amount");
  if (reserveIn <= 0n || reserveOut <= 0n) throw new AmmError("liquidity");
  const withFee = amountIn * 997n;
  return (withFee * reserveOut) / (reserveIn * 1000n + withFee);
}

/** The least input that gets `amountOut` out, after the fee (rounded up). */
export function getAmountIn(amountOut: bigint, reserveIn: bigint, reserveOut: bigint): bigint {
  if (amountOut <= 0n) throw new AmmError("amount");
  if (reserveIn <= 0n || reserveOut <= amountOut) throw new AmmError("liquidity");
  return (reserveIn * amountOut * 1000n) / ((reserveOut - amountOut) * 997n) + 1n;
}

/** What `amountA` is worth in B at the pool's current ratio (no fee). */
export function quote(amountA: bigint, reserveA: bigint, reserveB: bigint): bigint {
  if (amountA <= 0n) throw new AmmError("amount");
  if (reserveA <= 0n || reserveB <= 0n) throw new AmmError("liquidity");
  return (amountA * reserveB) / reserveA;
}

/** The least the swap may pay out: the quote less the slippage setting (rounded down). */
export function minimumOut(amountOut: bigint, slippageBps: number): bigint {
  return (amountOut * BigInt(10_000 - slippageBps)) / 10_000n;
}

/**
 * How far this swap moves the price, leaving the fee out: the pool's
 * price before compared with what this input actually gets, which comes to
 * amountIn / (reserveIn + amountIn). In basis points, rounded up.
 */
export function priceImpactBps(amountIn: bigint, reserveIn: bigint): number {
  if (amountIn <= 0n || reserveIn <= 0n) return 0;
  const total = reserveIn + amountIn;
  return Number((amountIn * 10_000n + total - 1n) / total);
}

/** The pool fee kept from this input (0.3%), in the input's base units. */
export function poolFee(amountIn: bigint): bigint {
  return (amountIn * BigInt(POOL_FEE_BPS)) / 10_000n;
}
