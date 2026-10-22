import { SEPOLIA_CHAIN_ID } from "@/lib/beryva/chains";

/**
 * Phase I-6: Beryva Swap, Beryva's own constant-product AMM (contracts/,
 * docs/contracts.md), on Sepolia only. ETH and test USDC; ETH goes through
 * WETH inside the router. SOL and BTC swaps need cross-chain bridges and
 * are "Coming later".
 *
 * The deployed addresses live here, in one place, and in docs/contracts.md.
 * null = not deployed yet: the Swap screen says so and nothing is built.
 * Mainnet use is a pause point (an independent audit first).
 */
export interface SwapContracts {
  chainId: typeof SEPOLIA_CHAIN_ID;
  factory: `0x${string}`;
  router: `0x${string}`;
  /** The ETH/USDC pool (WETH/USDC pair). */
  pair: `0x${string}`;
  /** WETH9 on Sepolia. */
  weth: `0x${string}`;
  /** The block the contracts were deployed in. */
  deployBlock: number;
}

const DEPLOYED: SwapContracts | null = null;

let testContracts: SwapContracts | null | undefined;

/** The deployed contracts, or null before they're deployed. */
export function swapContracts(): SwapContracts | null {
  return testContracts !== undefined ? testContracts : DEPLOYED;
}

/** Tests only. Pass undefined to go back to the deployed contracts. */
export function setSwapContractsForTests(contracts: SwapContracts | null | undefined) {
  testContracts = contracts;
}

export type SwapAsset = "ETH" | "USDC";
export const SWAP_ASSETS: SwapAsset[] = ["ETH", "USDC"];

/** The other side of a swap. */
export function otherSide(asset: SwapAsset): SwapAsset {
  return asset === "ETH" ? "USDC" : "ETH";
}

/** The pool keeps 0.3% of every swap's input for its liquidity providers (BeryvaPair.FEE_PER_THOUSAND). */
export const POOL_FEE_BPS = 30;

/** Slippage: how much less than the quote a swap may pay out before it reverts instead. In basis points. */
export const SLIPPAGE = { defaultBps: 50, minBps: 10, maxBps: 500, choicesBps: [10, 50, 100] } as const;

/** A signed swap stops working after this long (the router's deadline). Rebuilt with each fresh transaction. */
export const SWAP_DEADLINE_MINUTES = 20;

/** Price impact (in basis points): a warning from WARN, a strong one from HIGH, refused above MAX. */
export const PRICE_IMPACT = { warnBps: 100, highBps: 500, maxBps: 3_000 } as const;

/** Per swap and per rolling 24 hours, in each asset's own unit (swaps are counted apart from sends). */
export const SWAP_LIMITS: Record<SwapAsset, { perSwap: string; daily: string }> = {
  ETH: { perSwap: "1", daily: "3" },
  USDC: { perSwap: "1000", daily: "3000" },
};

/** Gas the review shows for a swap before the network can estimate it (USDC needs its approval first). */
export const SWAP_GAS_ESTIMATE = 160_000n;
export const APPROVE_GAS_ESTIMATE = 60_000n;

/** Per-user limits of the swap routes. */
export const SWAP_RATE_LIMITS = {
  quote: { limit: 120, windowSeconds: 60 },
  draft: { limit: 30, windowSeconds: 10 * 60 },
  approval: { limit: 20, windowSeconds: 10 * 60 },
} as const;

/** Reserves are read again after this long (quotes refresh live on the screen). */
export const RESERVES_CACHE_SECONDS = 5;
