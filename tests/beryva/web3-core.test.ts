import { describe, expect, it } from "vitest";
import { privateKeyToAccount } from "viem/accounts";
import { checksumAddress, isValidEvmAddress, normalizeEvmAddress, parseWalletAddress, shortenAddress } from "@/lib/beryva/address";
import { findAssetByToken, getAsset, listAssets } from "@/lib/beryva/assets";
import { formatAmount, parseAssetAmount } from "@/lib/beryva/units";
import { SEPOLIA_CHAIN_ID } from "@/lib/beryva/chains";

// Phase I-3: ported from Beryva's packages/web3/src/__tests__/wallet-transfer.test.ts
// ("recipient and amount validation"), adapted to Beryl's result-returning helpers,
// plus tests for what was added (checksum strictness, shortening, formatting).

// The BIP-39 test vector account Beryva's tests used ("abandon … about"), by its well-known key.
const ACCOUNT = privateKeyToAccount("0x1ab42cc412b618bdea3a599e3c9bae199ebf030895b039e9db1e30dafb12b727");
const FROM = ACCOUNT.address.toLowerCase();
const RECIPIENT = "0x00000000000000000000000000000000000000b0";

describe("addresses (ported)", () => {
  it("normalizes a valid address", () => {
    expect(parseWalletAddress("  0x00000000000000000000000000000000000000B0 ")).toEqual({ ok: true, address: RECIPIENT });
    expect(parseWalletAddress(ACCOUNT.address)).toEqual({ ok: true, address: FROM }); // correct checksum
  });

  it.each([
    ["garbage", "hello"],
    ["too short", "0x1234"],
    ["the zero address", "0x0000000000000000000000000000000000000000"],
    ["the USDC token contract", "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238"],
    ["a bad mixed-case checksum", ACCOUNT.address.replace(/[a-f]/, (c) => c.toUpperCase()).replace(/[A-F](?=[^A-F]*$)/, (c) => c.toLowerCase())],
  ])("rejects %s", (_name, raw) => {
    expect(parseWalletAddress(raw).ok).toBe(false);
  });
});

describe("addresses (added in Beryl)", () => {
  it("checks EIP-55 checksums on mixed case, which BitKorra's regex didn't", () => {
    const bad = ACCOUNT.address.replace(/[a-f]/, (c) => c.toUpperCase()).replace(/[A-F](?=[^A-F]*$)/, (c) => c.toLowerCase());
    expect(/^0x[a-fA-F0-9]{40}$/.test(bad)).toBe(true); // Beryva's old check would accept it
    expect(isValidEvmAddress(bad)).toBe(false);
    expect(isValidEvmAddress(ACCOUNT.address)).toBe(true);
    expect(isValidEvmAddress(ACCOUNT.address.toLowerCase())).toBe(true);
  });

  it("normalizes, checksums and shortens", () => {
    expect(normalizeEvmAddress(` ${ACCOUNT.address} `)).toBe(FROM);
    expect(checksumAddress(FROM)).toBe(ACCOUNT.address);
    expect(shortenAddress(ACCOUNT.address)).toBe(`${ACCOUNT.address.slice(0, 6)}…${ACCOUNT.address.slice(-4)}`);
  });
});

describe("amounts (ported)", () => {
  it("parses amounts in base units with BigInt", () => {
    expect(parseAssetAmount("1.5", 6)).toEqual({ ok: true, amount: 1_500_000n });
    expect(parseAssetAmount("0.000001", 6)).toEqual({ ok: true, amount: 1n });
    expect(parseAssetAmount("1", 18)).toEqual({ ok: true, amount: 10n ** 18n });
    expect(parseAssetAmount("123456789.123456789123456789", 18)).toEqual({ ok: true, amount: 123456789123456789123456789n });
  });

  it.each(["0", "0.0", "-1", "1e3", "1.0000001", ".5", "1,5", "", "abc"])("rejects the USDC amount %j", (raw) => {
    expect(parseAssetAmount(raw, 6).ok).toBe(false);
  });
});

describe("amounts (added in Beryl)", () => {
  it("formats balances: grouped, trimmed, rounded down, dust shown as less than", () => {
    expect(formatAmount(0n, 18)).toBe("0");
    expect(formatAmount(1_234_567n, 6)).toBe("1.234567");
    expect(formatAmount(1_500_000_000_000_000_000n, 18)).toBe("1.5");
    expect(formatAmount(1_234_567_890_000_000_000_000n, 18)).toBe("1,234.56789");
    expect(formatAmount(1_999_999_999_999_999_999n, 18)).toBe("1.999999"); // never rounds up
    expect(formatAmount(5n, 18)).toBe("<0.000001");
  });
});

describe("assets (ported)", () => {
  it("has Sepolia ETH and Circle's test USDC, nothing else, and finds them by token address in any case", () => {
    expect(listAssets(SEPOLIA_CHAIN_ID).map((a) => a.key)).toEqual(["ETH", "USDC"]);
    const usdc = getAsset(SEPOLIA_CHAIN_ID, "USDC")!;
    expect(usdc).toMatchObject({ symbol: "USDC", decimals: 6, tokenAddress: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238" });
    expect(getAsset(SEPOLIA_CHAIN_ID, "ETH")).toMatchObject({ decimals: 18, tokenAddress: null });
    expect(findAssetByToken(SEPOLIA_CHAIN_ID, "0x1C7D4B196CB0C7B01D743FBC6116A902379C7238")?.key).toBe("USDC");
    expect(findAssetByToken(SEPOLIA_CHAIN_ID, null)?.key).toBe("ETH");
    expect(getAsset(1, "USDC")).toBeNull(); // no mainnet assets
    expect(listAssets(1)).toEqual([]);
  });
});
