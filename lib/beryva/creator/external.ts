"use client";

import { getAddress } from "viem";
import { discoverBrowserWallets, ensureSepolia, requestAddress, sendCallFromWallet, WalletConnectionError, type Eip1193Provider } from "@/lib/beryva/connect";
import { connectSolanaWallet, discoverSolanaWallets, signAndSendOnDevnet, SolanaWalletError } from "@/lib/wallet-auth/solana-wallet";

/**
 * Phase W-2: paying or registering from the person's own wallet (Phantom
 * and other Solana wallets, MetaMask and other browser wallets). Beryl gives
 * the exact transaction or calls; the wallet shows them, signs and sends.
 * Only the wallet the person picked may send them.
 */
export async function sendSolanaFromWallet(address: string, messageB64u: string): Promise<string> {
  const found = (await discoverSolanaWallets()).filter((w) => w.canSend);
  if (found.length === 0) throw new SolanaWalletError("No Solana wallet in this browser can send this. Open Phantom or another Solana wallet and try again.");
  for (const w of found) {
    const account = await connectSolanaWallet(w);
    if (account.address !== address) continue;
    return signAndSendOnDevnet(w, account, messageB64u);
  }
  throw new SolanaWalletError(`Switch your Solana wallet to ${address.slice(0, 4)}…${address.slice(-4)} and try again.`);
}

async function waitForReceipt(provider: Eip1193Provider, hash: string, timeoutMs = 180_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const r = (await provider.request({ method: "eth_getTransactionReceipt", params: [hash] }).catch(() => null)) as { status?: string } | null;
    if (r?.status === "0x1") return;
    if (r?.status === "0x0") throw new WalletConnectionError("The USDC approval failed on the network. Nothing was paid.");
    await new Promise((res) => setTimeout(res, 3_000));
  }
  throw new WalletConnectionError("The USDC approval is taking a while. Check your wallet, then try again.");
}

/**
 * Sends each call in order from `address` on Sepolia, waiting for each one
 * before the next (a USDC approval must land before the payment that uses
 * it). Returns the last call's hash.
 */
export async function sendEvmCallsFromWallet(address: string, calls: { to: string; data: string; value: string }[], onStep?: (n: number) => void): Promise<string> {
  const wallets = await discoverBrowserWallets();
  if (wallets.length === 0) throw new WalletConnectionError("No Ethereum wallet in this browser. Open MetaMask or another wallet and try again.");
  const want = getAddress(address);
  for (const w of wallets) {
    const got = getAddress(await requestAddress(w.provider));
    if (got !== want) continue;
    await ensureSepolia(w.provider);
    let hash = "";
    for (const [n, call] of calls.entries()) {
      onStep?.(n);
      hash = await sendCallFromWallet(w.provider, { from: want, call });
      if (n < calls.length - 1) await waitForReceipt(w.provider, hash);
    }
    return hash;
  }
  throw new WalletConnectionError(`Switch your wallet to ${want.slice(0, 6)}…${want.slice(-4)} and try again.`);
}
