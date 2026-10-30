import { describe, expect, it } from "vitest";
import encodeQR from "qr";
import decodeQR from "qr/decode.js";
import { ADDRESS_PATTERNS, WALLET_ASSETS, WALLET_NETWORKS, addressForAsset, walletAsset } from "@/lib/beryva/networks";
import { deriveWallet } from "@/lib/beryva/keys/derive";
import { solanaRpcUrl, bitcoinEsploraUrl, passkeySite } from "@/server/beryva/config";
import { pinProblem } from "@/lib/beryva/keys/slots";

// Phase I-4: test networks only. This fails if a mainnet network, explorer
// or RPC is ever configured for the in-app wallet.

describe("test networks only", () => {
  it("four assets, each on a test network", () => {
    expect(WALLET_ASSETS.map((a) => `${a.key}@${a.network}`)).toEqual(["ETH@sepolia", "USDC@sepolia", "SOL@solana-devnet", "BTC@bitcoin-signet"]);
    for (const net of Object.values(WALLET_NETWORKS)) {
      expect(net.testnet).toBe(true);
      expect(net.name).toContain("(test network)");
    }
  });

  it("explorers point at the test networks, never mainnet", () => {
    expect(WALLET_NETWORKS.sepolia.explorerAddressUrl("0xabc")).toBe("https://sepolia.etherscan.io/address/0xabc");
    expect(WALLET_NETWORKS["solana-devnet"].explorerAddressUrl("Abc")).toBe("https://explorer.solana.com/address/Abc?cluster=devnet");
    expect(WALLET_NETWORKS["bitcoin-signet"].explorerAddressUrl("tb1q")).toBe("https://mempool.space/signet/address/tb1q");
  });

  it("server reads use devnet and signet by default", () => {
    expect(solanaRpcUrl()).toBe("https://api.devnet.solana.com");
    expect(bitcoinEsploraUrl()).toBe("https://mempool.space/signet/api");
  });

  it("Bitcoin addresses are test-network (tb1) addresses; mainnet bc1 ones are refused", () => {
    const w = deriveWallet(new Uint8Array(16));
    expect(w.addresses.btc.startsWith("tb1q")).toBe(true);
    expect(ADDRESS_PATTERNS.btc.test("bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu")).toBe(false);
  });

  it("faucets are https links, and every asset has one", () => {
    for (const a of WALLET_ASSETS) {
      expect(a.faucets.length).toBeGreaterThan(0);
      for (const f of a.faucets) expect(f.url).toMatch(/^https:\/\//);
    }
  });

  it("USDC shares the ETH address; SOL and BTC have their own", () => {
    const w = deriveWallet(new Uint8Array(16)).addresses;
    expect(addressForAsset(w, "USDC")).toBe(w.evm);
    expect(addressForAsset(w, "SOL")).toBe(w.sol);
    expect(addressForAsset(w, "BTC")).toBe(w.btc);
    expect(walletAsset("DOGE")).toBeNull();
  });
});

describe("receive QR codes", () => {
  it.each(["ETH", "SOL", "BTC"] as const)("the %s QR code decodes back to exactly the address", (key) => {
    const address = addressForAsset(deriveWallet(new Uint8Array(16)).addresses, key);
    const grid = encodeQR(address, "raw", { ecc: "medium", border: 4 });
    const scale = 4;
    const size = grid.length * scale;
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const v = grid[Math.floor(y / scale)]![Math.floor(x / scale)] ? 0 : 255;
        data.set([v, v, v, 255], (y * size + x) * 4);
      }
    expect(decodeQR({ width: size, height: size, data })).toBe(address);
  });
});

describe("passkey site and PIN rules", () => {
  it("relying party: BERYVA_RP_ID and BERYVA_ORIGIN, defaulting to the app URL (localhost in development)", () => {
    const saved = { ...process.env };
    try {
      delete process.env.BERYVA_RP_ID;
      delete process.env.BERYVA_ORIGIN;
      delete process.env.NEXT_PUBLIC_APP_URL;
      expect(passkeySite()).toEqual({ rpId: "localhost", origin: "http://localhost:3000", rpName: "BitKorra" });
      process.env.NEXT_PUBLIC_APP_URL = "https://abc-def.trycloudflare.com";
      expect(passkeySite()).toMatchObject({ rpId: "abc-def.trycloudflare.com", origin: "https://abc-def.trycloudflare.com" });
      process.env.BERYVA_ORIGIN = "https://wallet.beryl.app";
      process.env.BERYVA_RP_ID = "beryl.app";
      expect(passkeySite()).toMatchObject({ rpId: "beryl.app", origin: "https://wallet.beryl.app" });
    } finally {
      process.env = saved;
    }
  });

  it.each([
    ["12345", "length"],
    ["12a456", "digits"],
    ["777777", "repeated"],
    ["123456", "sequence"],
    ["987654", "sequence"],
    ["890123", "sequence"],
    ["123123", "common"],
    ["482913", null],
  ])("PIN %s: %s", (pin, problem) => {
    expect(pinProblem(pin)).toBe(problem);
  });
});
