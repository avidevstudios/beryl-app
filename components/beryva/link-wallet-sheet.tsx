"use client";

import { useEffect, useId, useState } from "react";
import { Globe, Smartphone, Wallet } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { NeverAskForKeys } from "@/components/beryva/testnet";
import { useLinkWallet, useRequestLinkMessage } from "@/hooks/beryva/use-beryva";
import {
  connectPhoneWallet,
  discoverBrowserWallets,
  requestAddress,
  signLinkMessage,
  walletErrorMessage,
  type BrowserWallet,
  type Eip1193Provider,
} from "@/lib/beryva/connect";
import { ApiError } from "@/lib/api-client";
import { WALLET_NICKNAME_MAX } from "@/lib/beryva/limits";
import type { LinkedWalletView } from "@/types/beryva";

type Step = { kind: "choose" } | { kind: "connecting"; via: string; phone?: boolean } | { kind: "signing"; via: string };

interface LinkWalletSheetProps {
  onClose: () => void;
  onLinked: (wallet: LinkedWalletView, alreadyLinked: boolean) => void;
  /** NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID; null hides phone wallets behind a "not set up" note. */
  walletConnectProjectId: string | null;
}

/**
 * Phase I-3: link an outside wallet. Pick a browser wallet (MetaMask and
 * others) or a phone wallet (WalletConnect), approve the connection, then
 * sign Beryl's Sign-In with Ethereum message. Signing proves you own the
 * wallet; it costs nothing and moves nothing.
 */
export function LinkWalletSheet({ onClose, onLinked, walletConnectProjectId }: LinkWalletSheetProps) {
  const nicknameId = useId();
  const [browserWallets, setBrowserWallets] = useState<BrowserWallet[] | null>(null);
  const [step, setStep] = useState<Step>({ kind: "choose" });
  const [nickname, setNickname] = useState("");
  const [error, setError] = useState<string | null>(null);
  const requestMessage = useRequestLinkMessage();
  const link = useLinkWallet();

  useEffect(() => {
    let live = true;
    void discoverBrowserWallets().then((found) => live && setBrowserWallets(found));
    return () => {
      live = false;
    };
  }, []);

  const run = async (via: string, connect: () => Promise<{ provider: Eip1193Provider; address: string; done?: () => Promise<void> }>, phone = false) => {
    setError(null);
    setStep({ kind: "connecting", via, phone });
    let session: Awaited<ReturnType<typeof connect>> | null = null;
    try {
      session = await connect();
      const { message } = await requestMessage.mutateAsync(session.address);
      setStep({ kind: "signing", via });
      const signature = await signLinkMessage(session.provider, session.address, message);
      const trimmed = nickname.trim();
      const result = await link.mutateAsync({ message, signature, ...(trimmed ? { nickname: trimmed } : {}) });
      onLinked(result.wallet, result.alreadyLinked);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : walletErrorMessage(err));
      setStep({ kind: "choose" });
    } finally {
      await session?.done?.();
    }
  };

  const viaBrowser = (wallet: BrowserWallet) => run(wallet.name, async () => ({ provider: wallet.provider, address: await requestAddress(wallet.provider) }));

  const viaPhone = () =>
    run(
      "your phone wallet",
      async () => {
        const theme = document.documentElement.classList.contains("dark") ? "dark" : "light";
        const phone = await connectPhoneWallet(walletConnectProjectId!, theme);
        return { provider: phone.provider, address: phone.address, done: phone.disconnect };
      },
      true
    );

  const busy = step.kind !== "choose";

  // WalletConnect's own window is on screen: step aside so its keyboard focus isn't trapped behind this sheet.
  if (step.kind === "connecting" && step.phone) {
    return (
      <p role="status" className="sr-only">
        Waiting for your phone wallet. Scan the code or pick your wallet in the WalletConnect window.
      </p>
    );
  }

  return (
    <Dialog title="Link a wallet" description="Prove you own a wallet by signing a message. It's free and moves nothing." onClose={busy ? () => {} : onClose}>
      <div className="flex flex-col gap-4">
        {busy ? (
          <div role="status" className="flex flex-col items-center gap-3 py-6 text-center">
            <Spinner className="h-6 w-6" />
            <p className="font-medium text-text">{step.kind === "connecting" ? `Approve the connection in ${step.via}…` : `Sign the message in ${step.via}…`}</p>
            <p className="max-w-xs text-sm text-text-muted">
              {step.kind === "signing"
                ? "Check that it says Beryl's address and the Sepolia network. Signing costs nothing."
                : "Your wallet asks you to share your address with Beryl."}
            </p>
          </div>
        ) : (
          <>
            <div>
              <label htmlFor={nicknameId} className="mb-1 block text-sm font-medium text-text">
                Nickname (optional)
              </label>
              <Input id={nicknameId} value={nickname} onChange={(e) => setNickname(e.target.value)} maxLength={WALLET_NICKNAME_MAX} placeholder="For example, Savings" />
            </div>

            <section aria-labelledby={`${nicknameId}-browser`} className="flex flex-col gap-2">
              <h3 id={`${nicknameId}-browser`} className="flex items-center gap-2 text-sm font-medium text-text">
                <Globe className="h-4 w-4 text-text-muted" aria-hidden="true" /> Browser wallet
              </h3>
              {browserWallets === null ? (
                <Spinner className="h-5 w-5" label="Looking for browser wallets" />
              ) : browserWallets.length === 0 ? (
                <p className="text-sm text-text-muted">No browser wallet found. Install one such as MetaMask, or use a phone wallet below.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {browserWallets.map((w) => (
                    <li key={w.id}>
                      <Button variant="secondary" className="w-full justify-start" onClick={() => void viaBrowser(w)}>
                        <Wallet className="h-5 w-5" aria-hidden="true" /> {w.name}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section aria-labelledby={`${nicknameId}-phone`} className="flex flex-col gap-2">
              <h3 id={`${nicknameId}-phone`} className="flex items-center gap-2 text-sm font-medium text-text">
                <Smartphone className="h-4 w-4 text-text-muted" aria-hidden="true" /> Phone wallet
              </h3>
              {walletConnectProjectId ? (
                <Button variant="secondary" className="w-full justify-start" onClick={() => void viaPhone()}>
                  <Smartphone className="h-5 w-5" aria-hidden="true" /> Connect with WalletConnect
                </Button>
              ) : (
                <p className="text-sm text-text-muted">Phone wallets aren&apos;t set up on this Beryl yet.</p>
              )}
            </section>

            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            <NeverAskForKeys />
          </>
        )}
      </div>
    </Dialog>
  );
}
