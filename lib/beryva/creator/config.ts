/**
 * Phase W-2: creator tips and paid posts. The one place their addresses,
 * tokens and limits live in the app. Sources: solana/programs/beryl-tips
 * and contracts/src/BerylTips.sol, BerylPaidPosts.sol; deployments:
 * docs/contracts.md. Test networks only (Solana devnet, Ethereum Sepolia).
 */
export const TIPS_PROGRAM_ID = "B9oecLNJC7SCTMbZc6G7UJSwj9mUpL9AwF6r3CFE5CEf";

/**
 * Circle's USDC on Solana devnet: the classic SPL Token mint Circle's own
 * faucet (https://faucet.circle.com, "Solana Devnet") hands out, 6
 * decimals like USDC everywhere. Chosen because it's the issuer's official
 * test token, so it behaves like real USDC and anyone can get some free.
 * It is the program's config mint (set at `initialize`).
 */
export const DEVNET_USDC_MINT = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
export const TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const ASSOCIATED_TOKEN_PROGRAM_ID = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";

/** Sepolia (deployed 2026-10-29, verified on Etherscan and Sourcify). */
export const SEPOLIA_CREATOR_CONTRACTS = {
  tips: "0x60C687622a8dDABe6aB4F9A935211cAC1D26113a",
  paidPosts: "0x08410EEE4f0F558Bf17Aa6c6488faF9B866fa04b",
  /** The block both were deployed in: the event index starts here. */
  deployBlock: 12_021_003n,
} as const;

export type CreatorChain = "solana" | "sepolia";
/** USDC means devnet USDC on Solana and Circle's test USDC on Sepolia. */
export type CreatorAsset = "SOL" | "ETH" | "USDC";

export const CHAIN_ASSETS: Record<CreatorChain, CreatorAsset[]> = {
  solana: ["SOL", "USDC"],
  sepolia: ["ETH", "USDC"],
};

export const CHAIN_LABELS: Record<CreatorChain, string> = {
  solana: "Solana devnet",
  sepolia: "Ethereum Sepolia",
};

export const ASSET_DECIMALS: Record<CreatorAsset, number> = { SOL: 9, ETH: 18, USDC: 6 };

/** Amount presets on the tip sheet, in whole units. */
export const TIP_PRESETS: Record<CreatorAsset, string[]> = {
  SOL: ["0.01", "0.05", "0.1"],
  ETH: ["0.001", "0.005", "0.01"],
  USDC: ["1", "5", "10"],
};

/** The least and most one tip or one price can be, in whole units (test networks, so modest). */
export const AMOUNT_LIMITS: Record<CreatorAsset, { min: string; max: string }> = {
  SOL: { min: "0.001", max: "10" },
  ETH: { min: "0.0001", max: "1" },
  USDC: { min: "0.1", max: "1000" },
};

export const NOTE_MAX = 140;

/** Must match fees::MAX_FEE_BPS (Rust) and BerylFees.MAX_FEE_BPS (Solidity). */
export const MAX_FEE_BPS = 500;

/** How long an on-chain access check is trusted (server cache). */
export const ACCESS_CACHE_SECONDS = 60;
/** At most one event-index run per chain this often. */
export const INDEX_MIN_SECONDS = 30;

/** Per-user rate limits for the new routes. */
export const CREATOR_RATE_LIMITS = {
  review: { limit: 30, windowMs: 10 * 60_000 },
  external: { limit: 30, windowMs: 10 * 60_000 },
  paid: { limit: 10, windowMs: 60 * 60_000 },
  media: { limit: 240, windowMs: 60_000 },
  dashboard: { limit: 60, windowMs: 60_000 },
} as const;

/** Paid media is served from the server after decryption: cap what it holds. */
export const PAID_MEDIA_MAX_BYTES = 60 * 1024 * 1024;

export function txExplorerUrl(chain: CreatorChain, hash: string): string {
  return chain === "solana" ? `https://explorer.solana.com/tx/${hash}?cluster=devnet` : `https://sepolia.etherscan.io/tx/${hash}`;
}

export function addressExplorerUrl(chain: CreatorChain, address: string): string {
  return chain === "solana" ? `https://explorer.solana.com/address/${address}?cluster=devnet` : `https://sepolia.etherscan.io/address/${address}`;
}

export function assetLabel(chain: CreatorChain, asset: CreatorAsset): string {
  return asset === "USDC" ? (chain === "solana" ? "devnet USDC" : "test USDC") : asset;
}
