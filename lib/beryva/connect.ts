"use client";

import { encodeFunctionData, erc20Abi, getAddress, toHex } from "viem";
import { SEPOLIA_CHAIN_ID } from "@/lib/beryva/chains";

/**
 * Phase I-3: talking to the person's own wallet in the browser, to read
 * its address and ask it to sign the link message. Beryl never sees a
 * private key or recovery phrase.
 *
 * Phase I-5: sending ETH or USDC from a linked wallet. The person's own
 * wallet shows the transaction, signs it and sends it (Beryl only asks);
 * Beryl then records the hash and checks it on the network.
 *
 * - Browser wallets (MetaMask and others): found with EIP-6963, so several
 *   installed wallets don't fight over window.ethereum; window.ethereum is
 *   the fallback for older wallets.
 * - Phone wallets: WalletConnect, loaded only when chosen (its QR code on a
 *   computer, a deep link on a phone).
 */

export interface Eip1193Provider {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
}

export interface BrowserWallet {
  id: string;
  name: string;
  provider: Eip1193Provider;
}

interface Eip6963Detail {
  info: { uuid: string; name: string; rdns: string };
  provider: Eip1193Provider;
}

/** Installed browser wallets. Icons aren't shown: they arrive as data: URLs, which the CSP doesn't allow. */
export function discoverBrowserWallets(waitMs = 300): Promise<BrowserWallet[]> {
  if (typeof window === "undefined") return Promise.resolve([]);
  return new Promise((resolve) => {
    const found = new Map<string, BrowserWallet>();
    const onAnnounce = (event: Event) => {
      const detail = (event as CustomEvent<Eip6963Detail>).detail;
      if (!detail?.info?.uuid || !detail.provider || found.has(detail.info.rdns || detail.info.uuid)) return;
      found.set(detail.info.rdns || detail.info.uuid, { id: detail.info.uuid, name: String(detail.info.name).slice(0, 40), provider: detail.provider });
    };
    window.addEventListener("eip6963:announceProvider", onAnnounce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    window.setTimeout(() => {
      window.removeEventListener("eip6963:announceProvider", onAnnounce);
      const legacy = (window as unknown as { ethereum?: Eip1193Provider }).ethereum;
      if (found.size === 0 && legacy && typeof legacy.request === "function") {
        found.set("legacy", { id: "legacy", name: "Browser wallet", provider: legacy });
      }
      resolve(Array.from(found.values()));
    }, waitMs);
  });
}

export async function requestAddress(provider: Eip1193Provider): Promise<string> {
  const accounts = (await provider.request({ method: "eth_requestAccounts" })) as unknown;
  const first = Array.isArray(accounts) ? accounts[0] : undefined;
  if (typeof first !== "string") throw new WalletConnectionError("Your wallet didn't share an address. Unlock it and try again.");
  return first;
}

/** personal_sign (EIP-191): the message as UTF-8 hex, then the address. */
export async function signLinkMessage(provider: Eip1193Provider, address: string, message: string): Promise<string> {
  const signature = await provider.request({ method: "personal_sign", params: [toHex(message), address] });
  if (typeof signature !== "string") throw new WalletConnectionError("Your wallet didn't return a signature. Try again.");
  return signature;
}

export interface PhoneWalletSession {
  provider: Eip1193Provider;
  address: string;
  disconnect: () => Promise<void>;
}

/** WalletConnect: opens its QR code (or wallet list on a phone) and waits for the wallet to connect. */
export async function connectPhoneWallet(projectId: string, themeMode: "light" | "dark", opts: { send?: boolean } = {}): Promise<PhoneWalletSession> {
  const { EthereumProvider } = await import("@walletconnect/ethereum-provider");
  const provider = await EthereumProvider.init({
    projectId,
    chains: [],
    optionalChains: [SEPOLIA_CHAIN_ID],
    showQrModal: true,
    methods: opts.send ? ["eth_sendTransaction"] : ["personal_sign"],
    optionalMethods: opts.send ? ["wallet_switchEthereumChain"] : [],
    events: ["accountsChanged"],
    metadata: {
      name: "Beryl",
      description: "Link your wallet to Beryva on Beryl (Sepolia test network).",
      url: window.location.origin,
      icons: [`${window.location.origin}/icon.png`],
    },
    qrModalOptions: { themeMode },
  });
  await provider.connect();
  const address = provider.accounts[0];
  if (!address) {
    await provider.disconnect().catch(() => {});
    throw new WalletConnectionError("Your wallet didn't share an address. Try again.");
  }
  return { provider, address, disconnect: () => provider.disconnect().catch(() => {}) };
}

export class WalletConnectionError extends Error {}

/** Phase I-5: asks the wallet to use Sepolia (the only network Beryva sends on). */
export async function ensureSepolia(provider: Eip1193Provider): Promise<void> {
  const current = await provider.request({ method: "eth_chainId" }).catch(() => null);
  if (typeof current === "string" && parseInt(current, 16) === SEPOLIA_CHAIN_ID) return;
  try {
    await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: toHex(SEPOLIA_CHAIN_ID) }] });
  } catch {
    throw new WalletConnectionError("Switch your wallet to the Sepolia test network, then try again.");
  }
  const after = await provider.request({ method: "eth_chainId" }).catch(() => null);
  if (typeof after !== "string" || parseInt(after, 16) !== SEPOLIA_CHAIN_ID) {
    throw new WalletConnectionError("Switch your wallet to the Sepolia test network, then try again.");
  }
}

/** Phase I-5: the wallet signs and sends an ETH or USDC transfer. Returns the transaction hash. */
export async function sendFromWallet(
  provider: Eip1193Provider,
  p: { from: string; asset: "ETH" | "USDC"; to: string; amount: bigint; usdcAddress: string }
): Promise<string> {
  const tx =
    p.asset === "ETH"
      ? { from: getAddress(p.from), to: getAddress(p.to), value: toHex(p.amount) }
      : {
          from: getAddress(p.from),
          to: getAddress(p.usdcAddress),
          value: "0x0",
          data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [getAddress(p.to), p.amount] }),
        };
  const hash = await provider.request({ method: "eth_sendTransaction", params: [tx] });
  if (typeof hash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(hash)) throw new WalletConnectionError("Your wallet didn't return a transaction. Check it before trying again.");
  return hash;
}

/** Phase I-6: the wallet sends exactly this call (a Beryva Swap step Beryl reviewed). Returns the transaction hash. */
export async function sendCallFromWallet(provider: Eip1193Provider, p: { from: string; call: { to: string; data: string; value: string } }): Promise<string> {
  const tx = { from: getAddress(p.from), to: getAddress(p.call.to), value: toHex(BigInt(p.call.value)), data: p.call.data };
  const hash = await provider.request({ method: "eth_sendTransaction", params: [tx] });
  if (typeof hash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(hash)) throw new WalletConnectionError("Your wallet didn't return a transaction. Check it before trying again.");
  return hash;
}

/** A short, specific message for anything a wallet throws (never the raw error text). */
export function walletErrorMessage(err: unknown, action: "linked" | "sent" = "linked"): string {
  if (err instanceof WalletConnectionError) return err.message;
  const code = (err as { code?: number } | null)?.code;
  const text = err instanceof Error ? err.message : "";
  if (code === 4001 || /user rejected|user denied|rejected the request|cancel/i.test(text)) return `You cancelled in your wallet. Nothing was ${action}.`;
  if (code === -32002) return "Your wallet already has a request waiting. Open your wallet and finish or close it.";
  if (/modal closed|proposal expired/i.test(text)) return "The connection was closed before your wallet finished. Try again.";
  return "Couldn't reach your wallet. Check it's unlocked and try again.";
}
