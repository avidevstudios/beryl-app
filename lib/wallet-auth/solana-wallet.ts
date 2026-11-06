"use client";

import { BRAND } from "@/lib/brand";

/**
 * Phase W-1: Solana browser wallets (Phantom, Solflare, Backpack and
 * others) through the Wallet Standard, without its npm packages: the page
 * and the wallets find each other with two window events, then talk
 * through the feature objects each wallet lists.
 *
 * - "wallet-standard:app-ready": the page announces itself; wallets that
 *   loaded first register in reply.
 * - "wallet-standard:register-wallet": a wallet that loads later
 *   registers itself.
 *
 * Only wallets that can connect and sign messages on Solana are offered.
 * Beryl never sees a private key or recovery phrase. Icons aren't shown:
 * wallets send them as data: URLs, which the CSP doesn't allow.
 */
export const SOLANA_DEVNET_CHAIN = "solana:devnet";

export interface StandardAccount {
  address: string;
  publicKey: Uint8Array;
  chains: readonly string[];
}

interface StandardWallet {
  name: string;
  chains: readonly string[];
  accounts: readonly StandardAccount[];
  features: Record<string, unknown>;
}

interface ConnectFeature {
  connect(input?: { silent?: boolean }): Promise<{ accounts: readonly StandardAccount[] }>;
}
interface DisconnectFeature {
  disconnect(): Promise<void>;
}
interface SignMessageFeature {
  signMessage(...inputs: { account: StandardAccount; message: Uint8Array }[]): Promise<readonly { signedMessage: Uint8Array; signature: Uint8Array }[]>;
}
interface SignAndSendFeature {
  signAndSendTransaction(
    ...inputs: { account: StandardAccount; transaction: Uint8Array; chain: string; options?: { commitment?: string } }[]
  ): Promise<readonly { signature: Uint8Array }[]>;
}

export interface SolanaWallet {
  name: string;
  /** Can sign and send transactions (needed for Beryl names, not for signing in). */
  canSend: boolean;
  wallet: StandardWallet;
}

function isSolanaWallet(w: StandardWallet): boolean {
  return Boolean(w.features["standard:connect"] && w.features["solana:signMessage"] && w.chains.some((c) => c.startsWith("solana:")));
}

/** The Solana wallets installed in this browser. */
export function discoverSolanaWallets(waitMs = 300): Promise<SolanaWallet[]> {
  if (typeof window === "undefined") return Promise.resolve([]);
  const found = new Map<string, StandardWallet>();
  const api = {
    register: (...wallets: StandardWallet[]) => {
      for (const w of wallets) if (isSolanaWallet(w)) found.set(w.name, w);
      return () => undefined;
    },
  };
  const onRegister = (event: Event) => {
    const callback = (event as CustomEvent<(a: typeof api) => void>).detail;
    if (typeof callback === "function") callback(api);
  };
  window.addEventListener("wallet-standard:register-wallet", onRegister);
  window.dispatchEvent(new CustomEvent("wallet-standard:app-ready", { detail: api }));
  return new Promise((resolve) => {
    setTimeout(() => {
      window.removeEventListener("wallet-standard:register-wallet", onRegister);
      resolve([...found.values()].map((wallet) => ({ name: wallet.name, canSend: Boolean(wallet.features["solana:signAndSendTransaction"]), wallet })));
    }, waitMs);
  });
}

export class SolanaWalletError extends Error {}

/** Asks the wallet to connect and returns its first account. */
export async function connectSolanaWallet(w: SolanaWallet): Promise<StandardAccount> {
  const connect = w.wallet.features["standard:connect"] as ConnectFeature;
  const { accounts } = await connect.connect();
  const account = accounts[0] ?? w.wallet.accounts[0];
  if (!account) throw new SolanaWalletError("The wallet didn't share an account.");
  return account;
}

export async function disconnectSolanaWallet(w: SolanaWallet): Promise<void> {
  const d = w.wallet.features["standard:disconnect"] as DisconnectFeature | undefined;
  await d?.disconnect().catch(() => undefined);
}

/** Signs the exact text (Sign-In with Solana). Returns the signature as base64. */
export async function signSolanaMessage(w: SolanaWallet, account: StandardAccount, message: string): Promise<string> {
  const feature = w.wallet.features["solana:signMessage"] as SignMessageFeature;
  const [out] = await feature.signMessage({ account, message: new TextEncoder().encode(message) });
  if (!out || out.signature.length !== 64) throw new SolanaWalletError("The wallet didn't sign.");
  let binary = "";
  for (const b of out.signature) binary += String.fromCharCode(b);
  return btoa(binary);
}

/**
 * The wallet signs and sends a transaction Beryl built (a Beryl Names
 * action) on devnet. `message` is the base64url message from the server;
 * the wallet gets it as an unsigned wire transaction (one empty
 * signature, then the message). Returns the signature, base58.
 */
export async function signAndSendOnDevnet(w: SolanaWallet, account: StandardAccount, messageB64u: string): Promise<string> {
  const feature = w.wallet.features["solana:signAndSendTransaction"] as SignAndSendFeature | undefined;
  if (!feature) throw new SolanaWalletError(`This wallet can't send transactions from ${BRAND.name}. Try Phantom or another Solana wallet.`);
  const message = fromB64u(messageB64u);
  const wire = new Uint8Array(1 + 64 + message.length);
  wire[0] = 1;
  wire.set(message, 65);
  const [out] = await feature.signAndSendTransaction({ account, transaction: wire, chain: SOLANA_DEVNET_CHAIN, options: { commitment: "confirmed" } });
  if (!out) throw new SolanaWalletError("The wallet didn't send it.");
  return base58(out.signature);
}

function fromB64u(text: string): Uint8Array {
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function base58(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = "";
  while (n > 0n) {
    out = ALPHABET[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = "1" + out;
  }
  return out;
}

/** A short, specific message for anything a wallet throws (never the raw error text). */
export function solanaWalletErrorMessage(err: unknown): string {
  if (err instanceof SolanaWalletError) return err.message;
  const text = err instanceof Error ? err.message.toLowerCase() : "";
  if (text.includes("reject") || text.includes("denied") || text.includes("cancel")) return "You cancelled in your wallet. Nothing was signed.";
  return "Your wallet didn't answer. Open it, check it's unlocked, and try again.";
}
