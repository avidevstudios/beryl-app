import { describe, expect, it } from "vitest";
import { webcrypto } from "node:crypto";
import { mnemonicToEntropy } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { HDKey } from "@scure/bip32";
import { privateKeyToAccount } from "viem/accounts";
import { parseTransaction, toHex as viemHex, type Hex } from "viem";
import { getBase58Encoder } from "@solana/kit";
import { Transaction } from "@scure/btc-signer";
import { checkRecipientAddress, guessAddressNetwork, parseUsername } from "@/lib/beryva/recipient-address";
import { buildEvmTransaction, checkSignedEvm, describeEvm, evmIntentHash, serializeUnsignedEvm } from "@/lib/beryva/tx/evm";
import { buildSolMessage, checkSignedSol, describeSol, encodeSolMessage, solIntentHash, solPriorityFee } from "@/lib/beryva/tx/sol";
import { buildBtcSend, checkSignedBtc, describeBtc, sweepVsize } from "@/lib/beryva/tx/btc";
import { btcChangeFromEntropy, signSend, SignRefusedError } from "@/lib/beryva/keys/sign";
import { DERIVATION_PATHS, seedFromEntropy } from "@/lib/beryva/keys/derive";
import { fromB64, fromHex, toHex } from "@/lib/beryva/keys/bytes";

// Public BIP-39 test phrases (never real funds).
const ABANDON = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const JUNK = "test test test test test test test test test test test junk";
const entropy = (phrase: string) => mnemonicToEntropy(phrase, wordlist);

const A = {
  evm: "0x9858EfFD232B4033E47d90003D41EC34EcaEda94",
  sol: "HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk",
  btc: "tb1q6rz28mcfaxtmd6v789l9rrlrusdprr9pqcpvkl",
  btcChange: "tb1q9u62588spffmq4dzjxsr5l297znf3z6j5p2688",
};
const B = { evm: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266", sol: "oeYf6KAJkLYhBuR8CiGc6L4D4Xtfepr85fuDgA9kq96", btc: "tb1qquv9lg5g2r4jkr0ahun0ddfg5xntxjelvmc7t8" };

describe("recipient addresses, per network", () => {
  it("accepts each network's own addresses", () => {
    expect(checkRecipientAddress("ETH", A.evm)).toEqual({ ok: true, address: A.evm.toLowerCase() });
    expect(checkRecipientAddress("USDC", A.evm.toLowerCase()).ok).toBe(true);
    expect(checkRecipientAddress("SOL", A.sol)).toEqual({ ok: true, address: A.sol });
    expect(checkRecipientAddress("BTC", A.btc)).toEqual({ ok: true, address: A.btc });
    expect(checkRecipientAddress("BTC", A.btc.toUpperCase())).toEqual({ ok: true, address: A.btc });
    // Signet P2TR (bech32m) and legacy testnet base58.
    expect(checkRecipientAddress("BTC", "tb1pqqqqp399et2xygdj5xreqhjjvcmzhxw4aywxecjdzew6hylgvsesf3hn0c").ok).toBe(true);
    expect(checkRecipientAddress("BTC", "mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn").ok).toBe(true);
  });

  it("checks the EIP-55 checksum on mixed-case Ethereum addresses", () => {
    const broken = A.evm.replace("EfFD", "efFD");
    const result = checkRecipientAddress("ETH", broken);
    expect(result.ok).toBe(false);
  });

  it("refuses the zero address and the USDC contract", () => {
    expect(checkRecipientAddress("ETH", "0x0000000000000000000000000000000000000000")).toMatchObject({ ok: false, reason: "not_wallet" });
    expect(checkRecipientAddress("USDC", "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238")).toMatchObject({ ok: false, reason: "not_wallet" });
  });

  it("checks Bitcoin checksums and refuses mainnet addresses", () => {
    const bad = A.btc.slice(0, -1) + (A.btc.endsWith("l") ? "m" : "l");
    expect(checkRecipientAddress("BTC", bad)).toMatchObject({ ok: false, reason: "invalid" });
    expect(checkRecipientAddress("BTC", "bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu")).toMatchObject({ ok: false, reason: "mainnet" });
    expect(checkRecipientAddress("BTC", "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa")).toMatchObject({ ok: false, reason: "mainnet" });
  });

  it("checks Solana base58 and refuses programs", () => {
    expect(checkRecipientAddress("SOL", "HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpq0")).toMatchObject({ ok: false });
    expect(checkRecipientAddress("SOL", "HAgk14JpMQLgt6rVgv7cBQFJ")).toMatchObject({ ok: false, reason: "invalid" });
    expect(checkRecipientAddress("SOL", "11111111111111111111111111111111")).toMatchObject({ ok: false, reason: "not_wallet" });
    expect(checkRecipientAddress("SOL", "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA")).toMatchObject({ ok: false, reason: "not_wallet" });
  });

  it("names the network when an address belongs to another one", () => {
    expect(checkRecipientAddress("BTC", A.evm)).toMatchObject({ ok: false, reason: "other_network", message: expect.stringContaining("Ethereum") });
    expect(checkRecipientAddress("ETH", A.sol)).toMatchObject({ ok: false, reason: "other_network", message: expect.stringContaining("Solana") });
    expect(checkRecipientAddress("SOL", A.btc)).toMatchObject({ ok: false, reason: "other_network", message: expect.stringContaining("Bitcoin") });
    expect(guessAddressNetwork(A.btc)).toBe("btc");
    expect(guessAddressNetwork("bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu")).toBe("btc-mainnet");
  });

  it("reads @usernames, never addresses", () => {
    expect(parseUsername("@Ann.Lee")).toBe("ann.lee");
    expect(parseUsername("ann_lee")).toBe("ann_lee");
    expect(parseUsername(A.evm)).toBeNull();
    expect(parseUsername(A.sol)).toBeNull();
    expect(parseUsername("@a")).toBeNull();
  });
});

describe("Ethereum (Sepolia) transactions", () => {
  const params = { from: A.evm, to: B.evm, nonce: 7, gas: 21_000n, maxFeePerGas: 30_000_000_000n, maxPriorityFeePerGas: 1_500_000_000n };

  it("builds, describes and signs an ETH send that matches viem's own signer (RFC 6979 vector)", async () => {
    const unsigned = serializeUnsignedEvm(buildEvmTransaction({ ...params, asset: "ETH", amount: 10n ** 15n }));
    const d = describeEvm(unsigned);
    expect(d).toMatchObject({ asset: "ETH", to: B.evm, amount: 10n ** 15n, maxFee: 21_000n * 30_000_000_000n, nonce: 7 });
    const hash = evmIntentHash(unsigned);
    const { signed } = signSend(entropy(ABANDON), { asset: "ETH", payload: unsigned, intentHash: hash, expect: { to: B.evm, amount: (10n ** 15n).toString() } });

    // The same key through viem's account (an independent signer) gives the same bytes.
    const seed = seedFromEntropy(entropy(ABANDON));
    const pk = viemHex(HDKey.fromMasterSeed(seed).derive(DERIVATION_PATHS.evm).privateKey!);
    const viemSigned = await privateKeyToAccount(pk).signTransaction(parseTransaction(unsigned) as never);
    expect(signed).toBe(viemSigned);

    const check = await checkSignedEvm(signed, unsigned, A.evm);
    expect(check.ok).toBe(true);
  });

  it("encodes USDC as transfer(to, amount) on Circle's contract", () => {
    const unsigned = serializeUnsignedEvm(buildEvmTransaction({ ...params, asset: "USDC", amount: 2_500_000n, gas: 65_000n }));
    const tx = parseTransaction(unsigned);
    expect(tx.to?.toLowerCase()).toBe("0x1c7d4b196cb0c7b01d743fbc6116a902379c7238");
    expect(tx.data?.slice(0, 10)).toBe("0xa9059cbb");
    expect(describeEvm(unsigned)).toMatchObject({ asset: "USDC", to: B.evm, amount: 2_500_000n });
  });

  it("refuses a transaction that changed, or was signed by another key", async () => {
    const unsigned = serializeUnsignedEvm(buildEvmTransaction({ ...params, asset: "ETH", amount: 1n }));
    const other = serializeUnsignedEvm(buildEvmTransaction({ ...params, asset: "ETH", amount: 2n }));
    const signedOther = signSend(entropy(ABANDON), { asset: "ETH", payload: other, intentHash: evmIntentHash(other), expect: { to: B.evm, amount: "2" } }).signed;
    expect(await checkSignedEvm(signedOther, unsigned, A.evm)).toEqual({ ok: false, reason: "changed" });
    const byJunk = signSend(entropy(JUNK), { asset: "ETH", payload: unsigned, intentHash: evmIntentHash(unsigned), expect: { to: B.evm, amount: "1" } }).signed;
    expect(await checkSignedEvm(byJunk, unsigned, A.evm)).toEqual({ ok: false, reason: "wrong_signer" });
    expect(await checkSignedEvm("0xzz", unsigned, A.evm)).toEqual({ ok: false, reason: "malformed" });
  });

  it("the worker refuses to sign anything but what was reviewed and approved", () => {
    const unsigned = serializeUnsignedEvm(buildEvmTransaction({ ...params, asset: "ETH", amount: 5n }));
    const hash = evmIntentHash(unsigned);
    expect(() => signSend(entropy(ABANDON), { asset: "ETH", payload: unsigned, intentHash: hash, expect: { to: A.evm, amount: "5" } })).toThrow(SignRefusedError);
    expect(() => signSend(entropy(ABANDON), { asset: "ETH", payload: unsigned, intentHash: hash, expect: { to: B.evm, amount: "6" } })).toThrow(SignRefusedError);
    expect(() => signSend(entropy(ABANDON), { asset: "ETH", payload: unsigned, intentHash: "00".repeat(32), expect: { to: B.evm, amount: "5" } })).toThrow(/changed/);
    expect(() => signSend(entropy(ABANDON), { asset: "USDC", payload: unsigned, intentHash: hash, expect: { to: B.evm, amount: "5" } })).toThrow(SignRefusedError);
  });

  it("refuses other chains and contract calls when describing", () => {
    const mainnet = viemHex(new Uint8Array([2]));
    expect(() => describeEvm(mainnet as Hex)).toThrow();
  });
});

describe("Solana (devnet) transactions", () => {
  const base = { from: B.sol, to: A.sol, blockhash: "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N", lastValidBlockHeight: 100n };

  it("uses the System Program transfer layout (u32 2, u64 lamports)", () => {
    const message = buildSolMessage({ ...base, lamports: 1000n, microLamportsPerUnit: 0n });
    expect(toHex(message)).toContain("02000000e803000000000000");
    expect(describeSol(message)).toEqual({ from: B.sol, to: A.sol, lamports: 1000n, fee: 5000n, blockhash: base.blockhash });
  });

  it("adds a priority fee with the compute budget instructions", () => {
    const message = buildSolMessage({ ...base, lamports: 1000n, microLamportsPerUnit: 10_000n });
    expect(solPriorityFee(10_000n)).toBe(6n);
    expect(describeSol(message).fee).toBe(5000n + 6n);
  });

  it("signs with the phrase's Solana key; Node's own Ed25519 verifies it", async () => {
    const message = buildSolMessage({ ...base, lamports: 123_456n, microLamportsPerUnit: 0n });
    const payload = encodeSolMessage(message);
    const { signed } = signSend(entropy(JUNK), { asset: "SOL", payload, intentHash: solIntentHash(message), expect: { to: A.sol, amount: "123456" } });
    const wire = fromB64(signed);
    const key = await webcrypto.subtle.importKey("raw", new Uint8Array(getBase58Encoder().encode(B.sol) as unknown as Uint8Array), { name: "Ed25519" }, false, ["verify"]);
    expect(await webcrypto.subtle.verify({ name: "Ed25519" }, key, wire.slice(1, 65), wire.slice(65))).toBe(true);
    expect(checkSignedSol(signed, message, B.sol).ok).toBe(true);
    expect(checkSignedSol(signed, message, A.sol)).toEqual({ ok: false, reason: "wrong_signer" });
    const other = buildSolMessage({ ...base, lamports: 1n, microLamportsPerUnit: 0n });
    expect(checkSignedSol(signed, other, B.sol)).toMatchObject({ ok: false });
  });

  it("refuses to sign a transfer from another wallet", () => {
    const message = buildSolMessage({ ...base, from: A.sol, to: B.sol, lamports: 1n, microLamportsPerUnit: 0n });
    expect(() =>
      signSend(entropy(JUNK), { asset: "SOL", payload: encodeSolMessage(message), intentHash: solIntentHash(message), expect: { to: B.sol, amount: "1" } })
    ).toThrow(/isn't from your wallet/);
  });
});

describe("Bitcoin (signet) transactions", () => {
  const utxos = [
    { txid: "aa".repeat(32), vout: 0, value: 100_000n, address: A.btc },
    { txid: "bb".repeat(32), vout: 1, value: 50_000n, address: A.btcChange },
  ];

  it("derives the change address on BIP-84's change branch", () => {
    expect(btcChangeFromEntropy(entropy(ABANDON))).toBe(A.btcChange);
  });

  it("picks coins, pays the fee rate and sends change back", () => {
    const built = buildBtcSend({ utxos, to: B.btc, amount: 120_000n, feeRate: 2, changeAddress: A.btcChange });
    if (!built.ok) throw new Error("expected a transaction");
    expect(built.fee).toBeGreaterThan(0n);
    expect(built.amount + built.fee + built.change).toBe(150_000n);
    const d = describeBtc(built.psbt, [A.btc, A.btcChange]);
    expect(d).toMatchObject({ to: B.btc, amount: 120_000n, fee: built.fee, change: built.change, txid: built.txid });
  });

  it("sends everything minus the fee for Max, and says when coins don't cover it", () => {
    const max = buildBtcSend({ utxos, to: B.btc, amount: "max", feeRate: 3, changeAddress: A.btcChange });
    if (!max.ok) throw new Error("expected a transaction");
    expect(max.change).toBe(0n);
    expect(max.fee).toBe(BigInt(sweepVsize(2, B.btc)) * 3n);
    expect(max.amount).toBe(150_000n - max.fee);
    expect(buildBtcSend({ utxos, to: B.btc, amount: 149_990n, feeRate: 2, changeAddress: A.btcChange })).toMatchObject({ ok: false, reason: "insufficient" });
    expect(buildBtcSend({ utxos, to: B.btc, amount: 100n, feeRate: 2, changeAddress: A.btcChange })).toEqual({ ok: false, reason: "dust" });
  });

  it("signs every input with the right key; the signed id is the approved id", () => {
    const built = buildBtcSend({ utxos, to: B.btc, amount: 120_000n, feeRate: 2, changeAddress: A.btcChange });
    if (!built.ok) throw new Error("expected a transaction");
    const { signed } = signSend(entropy(ABANDON), { asset: "BTC", payload: built.psbt, intentHash: built.txid, expect: { to: B.btc, amount: "120000" } });
    const tx = Transaction.fromRaw(fromHex(signed));
    expect(tx.id).toBe(built.txid);
    expect(checkSignedBtc(signed, built.txid)).toEqual({ ok: true, txid: built.txid });
    expect(checkSignedBtc(signed, "00".repeat(32))).toEqual({ ok: false, reason: "changed" });
    // The actual virtual size fits the estimate the fee was based on.
    expect(tx.vsize).toBeLessThanOrEqual(built.vsize);
  });

  it("refuses PSBTs that spend someone else's coins or pay two recipients", () => {
    const foreign = buildBtcSend({ utxos: [{ txid: "cc".repeat(32), vout: 0, value: 80_000n, address: B.btc }], to: A.btc, amount: 10_000n, feeRate: 1, changeAddress: B.btc });
    if (!foreign.ok) throw new Error("expected a transaction");
    expect(() => describeBtc(foreign.psbt, [A.btc, A.btcChange])).toThrow(/another wallet/);
    expect(() =>
      signSend(entropy(ABANDON), { asset: "BTC", payload: foreign.psbt, intentHash: foreign.txid, expect: { to: A.btc, amount: "10000" } })
    ).toThrow();
  });
});
