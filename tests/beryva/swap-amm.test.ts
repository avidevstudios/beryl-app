import { describe, expect, it } from "vitest";
import { getAmountIn, getAmountOut, minimumOut, poolFee, priceImpactBps, quote, AmmError } from "@/lib/beryva/swap/amm";
import { setSwapContractsForTests, SWAP_LIMITS, SLIPPAGE, PRICE_IMPACT, swapContracts } from "@/lib/beryva/swap-config";

// Phase I-6: the app's quote maths must be the contract's. These are the same
// vectors contracts/test/BeryvaSwap.t.sol checks BeryvaLibrary with
// (test_quoteVectors), computed independently with exact integers.

describe("BitKorra Swap maths matches the contract", () => {
  it("getAmountOut, getAmountIn and quote give the Foundry vectors", () => {
    expect(getAmountOut(10n ** 18n, 10n * 10n ** 18n, 30_000n * 10n ** 6n)).toBe(2_719_832_681n);
    expect(getAmountOut(3_000n * 10n ** 6n, 30_000n * 10n ** 6n, 10n * 10n ** 18n)).toBe(906_610_893_880_149_131n);
    expect(getAmountOut(1n, 1_000_000n, 1_000_000n)).toBe(0n);
    expect(getAmountOut(5n * 10n ** 15n, 10n ** 16n, 25n * 10n ** 6n)).toBe(8_316_649n);
    expect(getAmountIn(1_000n * 10n ** 6n, 10n * 10n ** 18n, 30_000n * 10n ** 6n)).toBe(345_865_181_752_153_011n);
    expect(quote(10n ** 18n, 10n * 10n ** 18n, 30_000n * 10n ** 6n)).toBe(3_000n * 10n ** 6n);
  });

  it("rounds in the pool's favour: getAmountIn is always enough, one unit less never is", () => {
    const rIn = 7_777n * 10n ** 15n;
    const rOut = 23_456_789_012n;
    for (const out of [1n, 999n, 123_456n, 9_999_999_999n]) {
      const amountIn = getAmountIn(out, rIn, rOut);
      expect(getAmountOut(amountIn, rIn, rOut)).toBeGreaterThanOrEqual(out);
      expect(getAmountOut(amountIn - 2n, rIn, rOut)).toBeLessThanOrEqual(out);
    }
  });

  it("refuses empty inputs and an empty pool, like the contract", () => {
    expect(() => getAmountOut(0n, 1n, 1n)).toThrow(AmmError);
    expect(() => getAmountOut(1n, 0n, 1n)).toThrow(AmmError);
    expect(() => getAmountIn(10n, 100n, 10n)).toThrow(AmmError);
  });

  it("minimum after slippage, price impact and the pool fee", () => {
    expect(minimumOut(10_000n, 50)).toBe(9_950n);
    expect(minimumOut(999n, 50)).toBe(994n); // rounded down
    expect(priceImpactBps(10n ** 18n, 10n * 10n ** 18n)).toBe(910);
    expect(priceImpactBps(1n, 10n ** 18n)).toBe(1); // rounded up, never shown as 0 for a real swap
    expect(priceImpactBps(0n, 10n)).toBe(0);
    expect(poolFee(10n ** 18n)).toBe(3n * 10n ** 15n);
  });
});

describe("swap config", () => {
  it("keeps limits and settings sane, and only Sepolia contracts", () => {
    expect(SLIPPAGE.defaultBps).toBe(50);
    expect(SLIPPAGE.choicesBps.every((b) => b >= SLIPPAGE.minBps && b <= SLIPPAGE.maxBps)).toBe(true);
    expect(PRICE_IMPACT.warnBps).toBeLessThan(PRICE_IMPACT.highBps);
    expect(PRICE_IMPACT.highBps).toBeLessThan(PRICE_IMPACT.maxBps);
    expect(Object.keys(SWAP_LIMITS).sort()).toEqual(["ETH", "USDC"]);
    setSwapContractsForTests(undefined);
    const deployed = swapContracts();
    if (deployed) {
      expect(deployed.chainId).toBe(11155111);
      for (const a of [deployed.factory, deployed.router, deployed.pair, deployed.weth]) expect(a).toMatch(/^0x[0-9a-fA-F]{40}$/);
      // WETH9 on Sepolia.
      expect(deployed.weth.toLowerCase()).toBe("0x7b79995e5f793a07bc00c21412e50ecae098e7f9");
    }
  });
});
