import { HDKey } from "@scure/bip32";
import { entropyToMnemonic, mnemonicToSeedSync } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { secp256k1 } from "@noble/curves/secp256k1";
import { ed25519 } from "@noble/curves/ed25519";
import { p256 } from "@noble/curves/p256";
import { mapHashToField } from "@noble/curves/abstract/modular";
import { hkdf } from "@noble/hashes/hkdf";
import { sha256 } from "@noble/hashes/sha2";
import { keccak_256 } from "@noble/hashes/sha3";
import { p2wpkh, TEST_NETWORK } from "@scure/btc-signer";
import { getAddressDecoder } from "@solana/kit";
import { getAddress } from "viem";
import { slip10Ed25519 } from "@/lib/beryva/keys/slip10";
import { toHex, utf8, wipe } from "@/lib/beryva/keys/bytes";
import type { WalletAddresses } from "@/lib/beryva/networks";

/**
 * Phase I-4: from the recovery phrase to the wallet's addresses, with each
 * ecosystem's standard path, so importing the same 12 words into MetaMask,
 * Phantom or a Bitcoin wallet shows the same addresses
 * (docs/beryva-key-design.md section 2). Runs in the key worker only.
 *
 * Test networks only: Bitcoin uses coin type 1 and `tb` addresses (signet).
 */
export const DERIVATION_PATHS = {
  evm: "m/44'/60'/0'/0/0",
  sol: "m/44'/501'/0'/0'",
  /** Receive address `i` on Bitcoin's test networks (BIP-84, coin type 1). */
  btcReceive: (i: number) => `m/84'/1'/0'/0/${i}`,
  btcChange: (i: number) => `m/84'/1'/0'/1/${i}`,
} as const;

/** 16 bytes of entropy = 12 words. No BIP-39 passphrase, so other wallets see the same addresses. */
export function seedFromEntropy(entropy: Uint8Array): Uint8Array {
  return mnemonicToSeedSync(entropyToMnemonic(entropy, wordlist), "");
}

export function evmAddressFromSeed(seed: Uint8Array, path: string = DERIVATION_PATHS.evm): string {
  const node = HDKey.fromMasterSeed(seed).derive(path);
  const uncompressed = secp256k1.ProjectivePoint.fromHex(node.publicKey!).toRawBytes(false);
  node.wipePrivateData();
  return getAddress(`0x${toHex(keccak_256(uncompressed.slice(1)).slice(-20))}`);
}

export function solAddressFromSeed(seed: Uint8Array, path: string = DERIVATION_PATHS.sol): string {
  const priv = slip10Ed25519(seed, path);
  const pub = ed25519.getPublicKey(priv);
  wipe(priv);
  return getAddressDecoder().decode(pub);
}

/**
 * BIP-84 native SegWit address. `network` defaults to Bitcoin's test
 * networks (`tb`); the tests also pass BIP-84's mainnet settings to check
 * the derivation against its published vectors. The app never does.
 */
export function btcAddressFromSeed(seed: Uint8Array, path: string = DERIVATION_PATHS.btcReceive(0), network = TEST_NETWORK): string {
  const node = HDKey.fromMasterSeed(seed).derive(path);
  const address = p2wpkh(node.publicKey!, network).address!;
  node.wipePrivateData();
  return address;
}

/**
 * The lock-proof key (P-256), derived from the phrase so that whoever opens
 * the wallet (with the PIN, a passkey or the phrase) can prove it to the
 * server, and nobody else can. Its public half is stored at setup.
 */
export function lockProofKeyFromEntropy(entropy: Uint8Array): { privateKey: Uint8Array; publicKey: string } {
  const okm = hkdf(sha256, entropy, utf8("beryva"), utf8("beryva lock proof v1"), 48);
  const privateKey = mapHashToField(okm, p256.CURVE.n);
  wipe(okm);
  return { privateKey, publicKey: toHex(p256.getPublicKey(privateKey, true)) };
}

export interface DerivedWallet {
  addresses: WalletAddresses;
  lockProofPublicKey: string;
}

/** Everything public about a wallet, from its entropy. Wipes the seed. */
export function deriveWallet(entropy: Uint8Array): DerivedWallet {
  const seed = seedFromEntropy(entropy);
  try {
    const addresses = { evm: evmAddressFromSeed(seed), sol: solAddressFromSeed(seed), btc: btcAddressFromSeed(seed) };
    const proof = lockProofKeyFromEntropy(entropy);
    wipe(proof.privateKey);
    return { addresses, lockProofPublicKey: proof.publicKey };
  } finally {
    wipe(seed);
  }
}
