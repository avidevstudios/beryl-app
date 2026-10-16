import { describe, expect, it } from "vitest";
import { mnemonicToSeedSync } from "@scure/bip39";
import { ed25519 } from "@noble/curves/ed25519";
import { p256 } from "@noble/curves/p256";
import { NETWORK } from "@scure/btc-signer";
import { mnemonicToAccount } from "viem/accounts";
import { slip10Ed25519, parseHardenedPath } from "@/lib/beryva/keys/slip10";
import {
  DERIVATION_PATHS,
  btcAddressFromSeed,
  deriveWallet,
  evmAddressFromSeed,
  lockProofKeyFromEntropy,
  seedFromEntropy,
  solAddressFromSeed,
} from "@/lib/beryva/keys/derive";
import { entropyToWords, makeWordCheck, newEntropy, wordsToEntropy } from "@/lib/beryva/keys/phrase";
import { fromHex, toHex } from "@/lib/beryva/keys/bytes";
import { ADDRESS_PATTERNS } from "@/lib/beryva/networks";

// Phase I-4: every derivation path against published vectors
// (docs/beryva-key-design.md section 2).

const ABANDON = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const ABANDON_ENTROPY = new Uint8Array(16); // "abandon … about" is all-zero entropy
const seed = mnemonicToSeedSync(ABANDON, "");

describe("SLIP-0010 ed25519 (official test vectors)", () => {
  const vector1 = fromHex("000102030405060708090a0b0c0d0e0f");
  it.each([
    ["m", "2b4be7f19ee27bbf30c667b642d5f4aa69fd169872f8fc3059c08ebae2eb19e7", "a4b2856bfec510abab89753fac1ac0e1112364e7d250545963f135f2a33188ed"],
    ["m/0'", "68e0fe46dfb67e368c75379acec591dad19df3cde26e63b93a8e704f1dade7a3", "8c8a13df77a28f3445213a0f432fde644acaa215fc72dcdf300d5efaa85d350c"],
    ["m/0'/1'", "b1d0bad404bf35da785a64ca1ac54b2617211d2777696fbffaf208f746ae84f2", "1932a5270f335bed617d5b935c80aedb1a35bd9fc1e31acafd5372c30f5c1187"],
    ["m/0'/1'/2'", "92a5b23c0b8a99e37d07df3fb9966917f5d06e02ddbd909c7e184371463e9fc9", "ae98736566d30ed0e9d2f4486a64bc95740d89c7db33f52121f8ea8f76ff0fc1"],
    ["m/0'/1'/2'/2'", "30d1dc7e5fc04c31219ab25a27ae00b50f6fd66622f6e9c913253d6511d1e662", "8abae2d66361c879b900d204ad2cc4984fa2aa344dd7ddc46007329ac76c429c"],
    ["m/0'/1'/2'/2'/1000000000'", "8f94d394a8e8fd6b1bc2f3f49f5c47e385281d5c17e65324b0f62483e37e8793", "3c24da049451555d51a7014a37337aa4e12d41e485abccfa46b47dfb2af54b7a"],
  ])("vector 1, %s", (path, priv, pub) => {
    const key = slip10Ed25519(vector1, path);
    expect(toHex(key)).toBe(priv);
    expect(toHex(ed25519.getPublicKey(key))).toBe(pub);
  });

  const vector2 = fromHex("fffcf9f6f3f0edeae7e4e1dedbd8d5d2cfccc9c6c3c0bdbab7b4b1aeaba8a5a29f9c999693908d8a8784817e7b7875726f6c696663605d5a5754514e4b484542");
  it.each([
    ["m", "171cb88b1b3c1db25add599712e36245d75bc65a1a5c9e18d76f9f2b1eab4012"],
    ["m/0'", "1559eb2bbec5790b0c65d8693e4d0875b1747f4970ae8b650486ed7470845635"],
    ["m/0'/2147483647'", "ea4f5bfe8694d8bb74b7b59404632fd5968b774ed545e810de9c32a4fb4192f4"],
    ["m/0'/2147483647'/1'", "3757c7577170179c7868353ada796c839135b3d30554bbb74a4b1e4a5a58505c"],
    ["m/0'/2147483647'/1'/2147483646'", "5837736c89570de861ebc173b1086da4f505d4adb387c6a1b1342d5e4ac9ec72"],
  ])("vector 2, %s", (path, priv) => {
    expect(toHex(slip10Ed25519(vector2, path))).toBe(priv);
  });

  it("refuses non-hardened levels (ed25519 has none)", () => {
    expect(() => parseHardenedPath("m/44'/501'/0/0")).toThrow();
  });
});

describe("addresses for the known test phrase", () => {
  it("ETH and USDC: m/44'/60'/0'/0/0, the same as MetaMask's first account (and viem's own derivation)", () => {
    expect(evmAddressFromSeed(seed)).toBe("0x9858EfFD232B4033E47d90003D41EC34EcaEda94");
    expect(evmAddressFromSeed(seed)).toBe(mnemonicToAccount(ABANDON).address);
  });

  it("SOL: m/44'/501'/0'/0', the address Phantom shows for this phrase", () => {
    expect(DERIVATION_PATHS.sol).toBe("m/44'/501'/0'/0'");
    expect(solAddressFromSeed(seed)).toBe("HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk");
  });

  it("BTC: BIP-84's published mainnet vectors (checks the derivation code)", () => {
    expect(btcAddressFromSeed(seed, "m/84'/0'/0'/0/0", NETWORK)).toBe("bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu");
    expect(btcAddressFromSeed(seed, "m/84'/0'/0'/0/1", NETWORK)).toBe("bc1qnjg0jd8228aq7egyzacy8cys3knf9xvrerkf9g");
    expect(btcAddressFromSeed(seed, "m/84'/0'/0'/1/0", NETWORK)).toBe("bc1q8c6fshw2dlwun7ekn9qwf37cu2rn755upcp6el");
  });

  it("BTC on signet: coin type 1 and a tb1 address (what Sparrow or Electrum show in signet mode)", () => {
    expect(DERIVATION_PATHS.btcReceive(0)).toBe("m/84'/1'/0'/0/0");
    expect(btcAddressFromSeed(seed)).toBe("tb1q6rz28mcfaxtmd6v789l9rrlrusdprr9pqcpvkl");
  });

  it("deriveWallet gives all three addresses from the entropy, in the expected shapes", () => {
    expect(toHex(seedFromEntropy(ABANDON_ENTROPY))).toBe(toHex(seed));
    const wallet = deriveWallet(ABANDON_ENTROPY);
    expect(wallet.addresses).toEqual({
      evm: "0x9858EfFD232B4033E47d90003D41EC34EcaEda94",
      sol: "HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk",
      btc: "tb1q6rz28mcfaxtmd6v789l9rrlrusdprr9pqcpvkl",
    });
    expect(wallet.addresses.evm).toMatch(ADDRESS_PATTERNS.evm);
    expect(wallet.addresses.sol).toMatch(ADDRESS_PATTERNS.sol);
    expect(wallet.addresses.btc).toMatch(ADDRESS_PATTERNS.btc);
  });

  it("the lock-proof key is fixed by the phrase and differs between phrases", () => {
    const a = lockProofKeyFromEntropy(ABANDON_ENTROPY);
    expect(lockProofKeyFromEntropy(ABANDON_ENTROPY).publicKey).toBe(a.publicKey);
    expect(toHex(p256.getPublicKey(a.privateKey, true))).toBe(a.publicKey);
    expect(lockProofKeyFromEntropy(newEntropy()).publicKey).not.toBe(a.publicKey);
  });
});

describe("the recovery phrase", () => {
  it("12 words from 16 random bytes, and back", () => {
    const entropy = newEntropy();
    const words = entropyToWords(entropy);
    expect(words).toHaveLength(12);
    const back = wordsToEntropy(`  ${words.join("   ").toUpperCase()} `);
    expect(back.ok && toHex(back.entropy)).toBe(toHex(entropy));
    expect(entropyToWords(ABANDON_ENTROPY).join(" ")).toBe(ABANDON);
  });

  it("refuses the wrong count, unknown words and a bad checksum", () => {
    expect(wordsToEntropy("abandon about")).toMatchObject({ ok: false, reason: "count" });
    expect(wordsToEntropy(ABANDON.replace("about", "beryl"))).toMatchObject({ ok: false, reason: "unknown_word", word: "beryl" });
    expect(wordsToEntropy(ABANDON.replace("about", "abandon"))).toMatchObject({ ok: false, reason: "checksum" });
  });

  it("the check asks for 3 different positions, each with 4 choices including the right word", () => {
    const words = entropyToWords(newEntropy());
    const check = makeWordCheck(words);
    expect(check).toHaveLength(3);
    expect(new Set(check.map((q) => q.position)).size).toBe(3);
    for (const q of check) {
      expect(q.choices).toHaveLength(4);
      expect(new Set(q.choices).size).toBe(4);
      expect(q.choices).toContain(words[q.position - 1]);
    }
  });
});
