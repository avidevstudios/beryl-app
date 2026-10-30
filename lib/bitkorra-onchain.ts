import { NAMES_PROGRAM_ID } from "@/lib/beryva/names/config";
import { addressExplorerUrl, SEPOLIA_CREATOR_CONTRACTS, TIPS_PROGRAM_ID } from "@/lib/beryva/creator/config";
import { ESCROW_PROGRAM_ID, SEPOLIA_ESCROW } from "@/lib/beryva/p2p/config";
import { swapContracts } from "@/lib/beryva/swap-config";

/** Phase S-1: the public repository with these contracts and programs (owner, 2026-10-30, MIT). */
export const CONTRACTS_REPO_URL = "https://github.com/avidevstudios/bitkorra-contracts";

/**
 * Phase S-1: BitKorra's own contracts and programs, for the landing page and
 * the public contracts repo's README. Read from the same config the app
 * uses, so the links can't drift from what's deployed. Their code names
 * (Beryl Names, BerylEscrow…) stay: renaming would mean new addresses.
 */
export interface OnchainItem {
  name: string;
  chain: "solana" | "sepolia";
  language: "Rust (Anchor)" | "Solidity";
  what: string;
  address: string;
  url: string;
}

export function onchainItems(): OnchainItem[] {
  const swap = swapContracts();
  const item = (name: string, chain: OnchainItem["chain"], what: string, address: string): OnchainItem => ({
    name,
    chain,
    language: chain === "solana" ? "Rust (Anchor)" : "Solidity",
    what,
    address,
    url: addressExplorerUrl(chain, address),
  });
  return [
    item("Beryl Escrow", "solana", "P2P escrow: the seller's coins stay locked until they release them, or an arbiter decides a dispute.", ESCROW_PROGRAM_ID),
    item("BerylEscrow", "sepolia", "The same P2P escrow for ETH and test USDC.", SEPOLIA_ESCROW.address),
    item("Beryl Names", "solana", "Names like ada.korra: register, records, transfer, release.", NAMES_PROGRAM_ID),
    item("Beryl Tips", "solana", "Tips and paid posts in SOL or devnet USDC, paid straight to the creator.", TIPS_PROGRAM_ID),
    item("BerylTips", "sepolia", "Tips in ETH or test USDC, paid straight to the creator.", SEPOLIA_CREATOR_CONTRACTS.tips),
    item("BerylPaidPosts", "sepolia", "Paid posts: one on-chain access record per buyer.", SEPOLIA_CREATOR_CONTRACTS.paidPosts),
    ...(swap
      ? [
          item("Swap router", "sepolia", "BitKorra Swap, a constant-product pool for ETH and test USDC (0.3% to liquidity providers).", swap.router),
          item("Swap factory", "sepolia", "Creates the swap pools.", swap.factory),
        ]
      : []),
  ];
}
