import { describe, expect, it } from "vitest";
import * as viemChains from "viem/chains";
import { BERYVA_CHAINS, BERYVA_CHAIN_IDS, SEPOLIA_CHAIN_ID, explorerAddressUrl, isBeryvaChainId } from "@/lib/beryva/chains";
import { listAssets } from "@/lib/beryva/assets";

// Phase I-3: Beryva is Sepolia only until the Phase 16 mainnet review.
// This test fails if any mainnet chain is ever enabled.

const mainnets = Object.values(viemChains).filter((c) => typeof c === "object" && c !== null && "id" in c && !(c as { testnet?: boolean }).testnet) as {
  id: number;
  name: string;
}[];

describe("Sepolia only", () => {
  it("enables exactly one chain: Sepolia (11155111), marked as a testnet", () => {
    expect(BERYVA_CHAIN_IDS).toEqual([11155111]);
    expect(SEPOLIA_CHAIN_ID).toBe(11155111);
    expect(BERYVA_CHAINS.every((c) => c.testnet === true)).toBe(true);
  });

  it("enables no mainnet chain, and no chain has assets except Sepolia", () => {
    expect(mainnets.length).toBeGreaterThan(50); // the check really looked at viem's mainnet list
    const enabledMainnets = mainnets.filter((c) => isBeryvaChainId(c.id));
    expect(enabledMainnets.map((c) => `${c.name} (${c.id})`)).toEqual([]);
    for (const c of mainnets) expect(listAssets(c.id)).toEqual([]);
    expect(isBeryvaChainId(1)).toBe(false);
  });

  it("links to Sepolia Etherscan, never the mainnet explorer", () => {
    expect(explorerAddressUrl("0xabc")).toBe("https://sepolia.etherscan.io/address/0xabc");
  });
});
