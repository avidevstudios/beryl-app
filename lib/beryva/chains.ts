import { defineChain } from "viem";

/**
 * Phase I-3: the networks Beryva can use. Sepolia testnet only, until the
 * Phase 16 mainnet review and the independent wallet security review
 * (docs/INTEGRATION_PLAN.md section 7). There is no mainnet chain
 * definition here on purpose; tests/beryva/chains.test.ts fails if one
 * is ever added.
 *
 * From Beryva (packages/web3/src/evm/chains.ts). Changed: the default RPC
 * (rpc.sepolia.org no longer answers reliably) is now a fallback for the
 * server in development only; the browser never gets an RPC URL.
 */
export const SEPOLIA_CHAIN_ID = 11155111;

export const sepolia = defineChain({
  id: SEPOLIA_CHAIN_ID,
  name: "Sepolia",
  nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: ["https://ethereum-sepolia-rpc.publicnode.com"] } },
  blockExplorers: { default: { name: "Etherscan (Sepolia)", url: "https://sepolia.etherscan.io" } },
  testnet: true,
});

/** Every chain Beryva may use. Adding to this list needs the Phase 16 mainnet review. */
export const BERYVA_CHAINS = [sepolia] as const;
export const BERYVA_CHAIN_IDS: readonly number[] = BERYVA_CHAINS.map((c) => c.id);

export function isBeryvaChainId(chainId: number): boolean {
  return BERYVA_CHAIN_IDS.includes(chainId);
}

export const EXPLORER_NAME = "Etherscan";
export const EXPLORER_URL = sepolia.blockExplorers.default.url;

export function explorerAddressUrl(address: string): string {
  return `${EXPLORER_URL}/address/${address}`;
}

/** Free Sepolia faucets for the empty state (links only; no API calls). */
export const FAUCETS = [
  { name: "Google Cloud Sepolia faucet", asset: "test ETH", url: "https://cloud.google.com/application/web3/faucet/ethereum/sepolia" },
  { name: "Circle USDC faucet", asset: "test USDC", url: "https://faucet.circle.com" },
] as const;
