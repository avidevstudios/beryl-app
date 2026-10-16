import { SEPOLIA_CHAIN_ID } from "@/lib/beryva/chains";

/**
 * Phase I-3: the coins Beryva shows. Sepolia ETH and Circle's test USDC.
 *
 * From Beryva (packages/web3/src/evm/assets.ts). Changed: the per-payment
 * maximums moved out (they belong to payments, phase I-5), each asset has
 * a display name, and addresses are kept checksummed for display and
 * compared lowercased.
 *
 * Why Circle's USDC: it's the official test version of USDC from Circle,
 * the issuer, with its own free faucet (faucet.circle.com), 6 decimals like
 * real USDC, and Beryva already checked its symbol() and decimals() on
 * chain and used it in its payment tests.
 */
export type BeryvaAssetKey = "ETH" | "USDC";

export interface BeryvaAsset {
  key: BeryvaAssetKey;
  symbol: string;
  name: string;
  decimals: number;
  /** Checksummed ERC-20 contract address; null for the chain's own coin. */
  tokenAddress: `0x${string}` | null;
}

const ASSETS: Record<number, Record<BeryvaAssetKey, BeryvaAsset>> = {
  [SEPOLIA_CHAIN_ID]: {
    ETH: { key: "ETH", symbol: "ETH", name: "Sepolia ETH", decimals: 18, tokenAddress: null },
    USDC: { key: "USDC", symbol: "USDC", name: "Test USDC", decimals: 6, tokenAddress: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238" },
  },
};

export const ASSET_KEYS: BeryvaAssetKey[] = ["ETH", "USDC"];

export function getAsset(chainId: number, key: BeryvaAssetKey): BeryvaAsset | null {
  return ASSETS[chainId]?.[key] ?? null;
}

export function listAssets(chainId: number): BeryvaAsset[] {
  const assets = ASSETS[chainId];
  return assets ? ASSET_KEYS.map((k) => assets[k]) : [];
}

/** The asset with this token contract (null = the chain's own coin). Case-insensitive. */
export function findAssetByToken(chainId: number, tokenAddress: string | null): BeryvaAsset | null {
  const wanted = tokenAddress === null ? null : tokenAddress.toLowerCase();
  return listAssets(chainId).find((a) => (a.tokenAddress === null ? null : a.tokenAddress.toLowerCase()) === wanted) ?? null;
}
