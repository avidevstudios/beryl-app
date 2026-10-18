import { EXPLORER_URL, SEPOLIA_CHAIN_ID } from "@/lib/beryva/chains";
import { getAsset } from "@/lib/beryva/assets";

/**
 * Phase I-4: the four assets of the Beryva in-app wallet and the test
 * network each one lives on. Test networks only (docs/INTEGRATION_PLAN.md
 * section 13): moving any of them to a real network is a pause point, and
 * tests/beryva/networks.test.ts fails if one is ever configured here.
 *
 * ETH and USDC share one Ethereum address. SOL and BTC have their own.
 */
export type WalletAssetKey = "ETH" | "USDC" | "SOL" | "BTC";
export type WalletNetworkKey = "sepolia" | "solana-devnet" | "bitcoin-signet";

export interface WalletNetwork {
  key: WalletNetworkKey;
  /** Shown on every asset and receive screen. */
  name: string;
  /** Always true. Kept so the tests can check it. */
  testnet: true;
  explorerName: string;
  explorerAddressUrl: (address: string) => string;
  /** Phase I-5: the explorer page of one transaction. */
  explorerTxUrl: (hash: string) => string;
  /** Phase I-5: the network's own coin (what fees are paid in). */
  feeSymbol: "ETH" | "SOL" | "BTC";
  feeDecimals: number;
  /** What someone might pick by mistake in another wallet (the wrong-network warning). */
  wrongNetworkExamples: string;
}

export interface WalletAsset {
  key: WalletAssetKey;
  symbol: string;
  name: string;
  decimals: number;
  network: WalletNetworkKey;
  /** ERC-20 contract on Sepolia (USDC); null for a network's own coin. */
  tokenAddress: string | null;
  faucets: { name: string; url: string }[];
}

export const WALLET_NETWORKS: Record<WalletNetworkKey, WalletNetwork> = {
  sepolia: {
    key: "sepolia",
    name: "Ethereum Sepolia (test network)",
    testnet: true,
    explorerName: "Etherscan (Sepolia)",
    explorerAddressUrl: (a) => `${EXPLORER_URL}/address/${a}`,
    explorerTxUrl: (h) => `${EXPLORER_URL}/tx/${h}`,
    feeSymbol: "ETH",
    feeDecimals: 18,
    wrongNetworkExamples: "Ethereum mainnet, Base, Arbitrum or any other network",
  },
  "solana-devnet": {
    key: "solana-devnet",
    name: "Solana devnet (test network)",
    testnet: true,
    explorerName: "Solana Explorer (devnet)",
    explorerAddressUrl: (a) => `https://explorer.solana.com/address/${a}?cluster=devnet`,
    explorerTxUrl: (h) => `https://explorer.solana.com/tx/${h}?cluster=devnet`,
    feeSymbol: "SOL",
    feeDecimals: 9,
    wrongNetworkExamples: "Solana mainnet or testnet",
  },
  "bitcoin-signet": {
    key: "bitcoin-signet",
    name: "Bitcoin signet (test network)",
    testnet: true,
    explorerName: "mempool.space (signet)",
    explorerAddressUrl: (a) => `https://mempool.space/signet/address/${a}`,
    explorerTxUrl: (h) => `https://mempool.space/signet/tx/${h}`,
    feeSymbol: "BTC",
    feeDecimals: 8,
    wrongNetworkExamples: "Bitcoin mainnet, testnet3 or testnet4",
  },
};

const usdc = getAsset(SEPOLIA_CHAIN_ID, "USDC")!;

export const WALLET_ASSETS: WalletAsset[] = [
  {
    key: "ETH",
    symbol: "ETH",
    name: "Sepolia ETH",
    decimals: 18,
    network: "sepolia",
    tokenAddress: null,
    faucets: [{ name: "Google Cloud Sepolia faucet", url: "https://cloud.google.com/application/web3/faucet/ethereum/sepolia" }],
  },
  {
    key: "USDC",
    symbol: "USDC",
    name: "Test USDC",
    decimals: usdc.decimals,
    network: "sepolia",
    tokenAddress: usdc.tokenAddress,
    faucets: [{ name: "Circle USDC faucet (pick Ethereum Sepolia)", url: "https://faucet.circle.com" }],
  },
  {
    key: "SOL",
    symbol: "SOL",
    name: "Devnet SOL",
    decimals: 9,
    network: "solana-devnet",
    tokenAddress: null,
    faucets: [{ name: "Solana faucet (pick devnet)", url: "https://faucet.solana.com" }],
  },
  {
    key: "BTC",
    symbol: "BTC",
    name: "Signet BTC",
    decimals: 8,
    network: "bitcoin-signet",
    tokenAddress: null,
    faucets: [
      { name: "Signet faucet", url: "https://signetfaucet.com" },
      { name: "Alt signet faucet", url: "https://alt.signetfaucet.com" },
    ],
  },
];

export const WALLET_ASSET_KEYS: WalletAssetKey[] = WALLET_ASSETS.map((a) => a.key);

export function walletAsset(key: string): WalletAsset | null {
  return WALLET_ASSETS.find((a) => a.key === key) ?? null;
}

/** The in-app wallet's public addresses: one per network. */
export interface WalletAddresses {
  /** Ethereum Sepolia (ETH and USDC), checksummed. */
  evm: string;
  /** Solana devnet, base58. */
  sol: string;
  /** Bitcoin signet, native SegWit (tb1q…), receive address 0. */
  btc: string;
}

export function addressForAsset(addresses: WalletAddresses, key: WalletAssetKey): string {
  return key === "SOL" ? addresses.sol : key === "BTC" ? addresses.btc : addresses.evm;
}

/** Address shapes (the server checks what the browser registers). */
export const ADDRESS_PATTERNS = {
  evm: /^0x[0-9a-fA-F]{40}$/,
  sol: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/,
  btc: /^tb1q[02-9ac-hj-np-z]{38}$/,
} as const;
