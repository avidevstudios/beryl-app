"use client";

import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { CoinGlyph } from "@/components/beryva/coin-glyph";
import { Spinner } from "@/components/ui/spinner";
import { api, ApiError } from "@/lib/api-client";
import { discoverBrowserWallets, requestAddress, signLinkMessage, walletErrorMessage, type BrowserWallet } from "@/lib/beryva/connect";
import {
  connectSolanaWallet,
  disconnectSolanaWallet,
  discoverSolanaWallets,
  signSolanaMessage,
  solanaWalletErrorMessage,
  type SolanaWallet,
} from "@/lib/wallet-auth/solana-wallet";

type Chain = "ethereum" | "solana";

interface WalletSignInProps {
  /** "signin": sign in to Beryl (or start a new account). "link": add a sign-in wallet to this account. */
  purpose: "signin" | "link";
  onDone: (result: { newUser?: boolean; wallet?: unknown }) => void;
}

const ENDPOINTS = {
  signin: { message: "/api/auth/wallet/message", verify: "/api/auth/wallet/verify" },
  link: { message: "/api/settings/sign-in/wallets/message", verify: "/api/settings/sign-in/wallets" },
} as const;

/**
 * Phase W-1: signing in to Beryl (or adding a sign-in wallet) with an
 * Ethereum wallet (Sign-In with Ethereum, MetaMask and other browser
 * wallets) or a Solana wallet (Sign-In with Solana, Phantom and others).
 * The wallet signs a message Beryl made for it: it costs nothing and
 * moves nothing. Beryl never asks for a recovery phrase.
 */
export function WalletSignIn({ purpose, onDone }: WalletSignInProps) {
  const [evm, setEvm] = useState<BrowserWallet[] | null>(null);
  const [sol, setSol] = useState<SolanaWallet[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void Promise.all([discoverBrowserWallets(), discoverSolanaWallets()]).then(([e, s]) => {
      if (!live) return;
      setEvm(e);
      setSol(s);
    });
    return () => {
      live = false;
    };
  }, []);

  const finish = async (chain: Chain, address: string, sign: (message: string) => Promise<string>) => {
    const { message } = await api.post<{ message: string }>(ENDPOINTS[purpose].message, { chain, address });
    const signature = await sign(message);
    onDone(await api.post<{ newUser?: boolean; wallet?: unknown }>(ENDPOINTS[purpose].verify, { chain, message, signature }));
  };

  const withEthereum = async (w: BrowserWallet) => {
    setError(null);
    setBusy(w.name);
    try {
      const address = await requestAddress(w.provider);
      await finish("ethereum", address, (m) => signLinkMessage(w.provider, address, m));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : walletErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const withSolana = async (w: SolanaWallet) => {
    setError(null);
    setBusy(w.name);
    try {
      const account = await connectSolanaWallet(w);
      await finish("solana", account.address, (m) => signSolanaMessage(w, account, m));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : solanaWalletErrorMessage(err));
      await disconnectSolanaWallet(w);
    } finally {
      setBusy(null);
    }
  };

  if (!evm || !sol) {
    return (
      <p className="flex items-center gap-2 text-sm text-text-muted">
        <Spinner /> Looking for wallets in this browser…
      </p>
    );
  }

  const none = evm.length === 0 && sol.length === 0;
  return (
    <div className="flex flex-col gap-3">
      {none ? (
        <p className="text-sm text-text-muted">
          No wallet found in this browser. Install an Ethereum wallet such as MetaMask or a Solana wallet such as Phantom, then reload this page.
        </p>
      ) : (
        <ul className="flex flex-col gap-3" aria-label="Wallets in this browser">
          {evm.map((w) => (
            <li key={`evm-${w.name}`}>
              <WalletOption name={w.name} chain="Ethereum" busy={busy === w.name} disabled={busy !== null} onClick={() => void withEthereum(w)} />
            </li>
          ))}
          {sol.map((w) => (
            <li key={`sol-${w.name}`}>
              <WalletOption name={w.name} chain="Solana" busy={busy === w.name} disabled={busy !== null} onClick={() => void withSolana(w)} />
            </li>
          ))}
        </ul>
      )}
      {busy && (
        <p role="status" className="text-sm text-text-muted">
          Check {busy}: approve the connection, then sign the message. Signing costs nothing.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      )}
    </div>
  );
}

/** Phase UI: one wallet as a 64 px card row (SignIn design): the chain's mark, the wallet's name, the chain. */
function WalletOption({ name, chain, busy, disabled, onClick }: { name: string; chain: "Ethereum" | "Solana"; busy: boolean; disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex h-16 w-full items-center gap-3.5 rounded-[18px] border border-border bg-surface px-4 text-left text-text transition-colors duration-fast hover:bg-surface-raised disabled:cursor-not-allowed disabled:opacity-60"
    >
      {busy ? (
        <span className="flex h-10 w-10 items-center justify-center">
          <Spinner className="h-5 w-5" />
        </span>
      ) : (
        <CoinGlyph symbol={chain === "Ethereum" ? "ETH" : "SOL"} square />
      )}
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold">{name}</span>
        <span className="block text-xs text-text-muted">{chain} wallet</span>
      </span>
      <ChevronRight className="h-[18px] w-[18px] shrink-0 text-text-muted" aria-hidden="true" />
    </button>
  );
}

/** Phase W-1: shown wherever a wallet-only account is made or kept. */
export const WALLET_ONLY_WARNING =
  "An account made with a wallet can only be recovered with that wallet. If you lose it, you lose the account. Add an email in Settings so you can always get back in.";
