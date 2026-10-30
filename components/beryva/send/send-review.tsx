"use client";

import { useEffect, useState } from "react";
import { Smartphone, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { Spinner } from "@/components/ui/spinner";
import { NeverAskForKeys } from "@/components/beryva/testnet";
import { CopyableCode, IRREVERSIBLE, PersonLine, ReviewList, ReviewRow } from "@/components/beryva/send/parts";
import { api, ApiError } from "@/lib/api-client";
import {
  connectPhoneWallet,
  discoverBrowserWallets,
  ensureSepolia,
  requestAddress,
  sendCallFromWallet,
  sendFromWallet,
  walletErrorMessage,
  type BrowserWallet,
  type Eip1193Provider,
} from "@/lib/beryva/connect";
import { walletAsset } from "@/lib/beryva/networks";
import type { SendView } from "@/types/beryva";

/**
 * Phase I-5: the review (DESIGN_SPEC.md sections 8 and 9): recipient (with
 * their name and photo when they're on Beryl), network, amount, the most
 * the network fee can be, total and estimated time, then "Transactions
 * can't be reversed" and "Confirm and send".
 *
 * Beryva wallet: confirming opens the confirm key page (a full page load:
 * it runs under its own stricter CSP), where the lock is checked for this
 * transaction. Linked wallet: the person's own wallet shows, signs and
 * sends it.
 */
export function SendReview({ send, onBack, walletConnectProjectId }: { send: SendView; onBack: () => void; backHref: string; walletConnectProjectId: string | null }) {
  const [externalStep, setExternalStep] = useState<"idle" | "choose" | "waiting">("idle");
  const [error, setError] = useState<string | null>(null);
  const sameCoin = send.fee.symbol === send.symbol;

  return (
    <div className="flex flex-col gap-4">
      <ReviewList>
        <ReviewRow label="To">
          <span className="flex flex-col gap-2">
            {send.recipient && <PersonLine person={send.recipient} />}
            {send.recipientName && <span className="font-medium">{send.recipientName}</span>}
            <CopyableCode value={send.to} label="Address" />
          </span>
        </ReviewRow>
        <ReviewRow label="Network">{send.network}</ReviewRow>
        <ReviewRow label="Amount" large>
          {send.amountFormatted} <span className="text-base text-text-muted">{send.symbol}</span>
        </ReviewRow>
        <ReviewRow label="Network fee">
          Up to {send.fee.maxFormatted} {send.fee.symbol}
          {send.fee.estimated !== send.fee.max && (
            <span className="block text-xs text-text-muted">
              Most likely about {send.fee.estimatedFormatted} {send.fee.symbol}
            </span>
          )}
          {send.fee.speed && (
            <span className="block text-xs text-text-muted">
              {send.fee.speed[0]!.toUpperCase() + send.fee.speed.slice(1)} speed, {send.fee.rate} sat/vB
            </span>
          )}
        </ReviewRow>
        <ReviewRow label="Total">
          {sameCoin ? (
            <>
              Up to {send.totalFormatted} {send.symbol}
            </>
          ) : (
            <>
              {send.amountFormatted} {send.symbol} plus up to {send.fee.maxFormatted} {send.fee.symbol} for the fee
            </>
          )}
        </ReviewRow>
        <ReviewRow label="Estimated time">{send.estimatedTime}</ReviewRow>
        <ReviewRow label="From">
          <span className="flex flex-col gap-1">
            <span>{send.source === "linked" ? "Your linked wallet" : "Your BitKorra wallet"}</span>
            <code className="break-all font-mono text-xs text-text-muted">{send.from}</code>
          </span>
        </ReviewRow>
      </ReviewList>

      {send.firstToAddress && (
        <Notice tone="warning" title="You haven't sent to this address before">
          Check every character of it with the person you&apos;re paying. Coins sent to a wrong address can&apos;t be brought back.
        </Notice>
      )}
      <Notice tone="warning" title="Test network">
        This is {walletAsset(send.asset)?.name} on {send.network}. It has no real money value. {IRREVERSIBLE}
      </Notice>

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}

      {send.source === "beryva" ? (
        <div className="flex flex-wrap gap-2">
          <Button size="lg" onClick={() => window.location.assign(`/wallet/keys/send/${send.sendId}`)}>
            Confirm and send
          </Button>
          <Button size="lg" variant="secondary" onClick={onBack}>
            Back
          </Button>
        </div>
      ) : externalStep === "idle" ? (
        <div className="flex flex-wrap gap-2">
          <Button size="lg" onClick={() => setExternalStep("choose")}>
            Confirm in your wallet
          </Button>
          <Button size="lg" variant="secondary" onClick={onBack}>
            Back
          </Button>
        </div>
      ) : (
        <LinkedWalletConfirm
          send={send}
          walletConnectProjectId={walletConnectProjectId}
          busy={externalStep === "waiting"}
          onBusy={(busy) => setExternalStep(busy ? "waiting" : "choose")}
          onError={setError}
          onCancel={() => setExternalStep("idle")}
        />
      )}
      <NeverAskForKeys />
    </div>
  );
}

/**
 * The linked wallet must be the one that holds `send.from`; it shows the transaction, signs and sends it.
 * Phase I-6: a swap step sends exactly the call Beryl reviewed (`send.call`); `onSent` replaces going to the receipt.
 */
export function LinkedWalletConfirm({
  send,
  walletConnectProjectId,
  busy,
  onBusy,
  onError,
  onCancel,
  onSent,
}: {
  send: SendView;
  walletConnectProjectId: string | null;
  busy: boolean;
  onBusy: (busy: boolean) => void;
  onError: (message: string | null) => void;
  onCancel: () => void;
  onSent?: (send: SendView) => void;
}) {
  const [wallets, setWallets] = useState<BrowserWallet[] | null>(null);
  useEffect(() => {
    let live = true;
    void discoverBrowserWallets().then((found) => live && setWallets(found));
    return () => {
      live = false;
    };
  }, []);

  const run = async (connect: () => Promise<{ provider: Eip1193Provider; address: string; done?: () => Promise<void> }>) => {
    onError(null);
    onBusy(true);
    let session: Awaited<ReturnType<typeof connect>> | null = null;
    try {
      session = await connect();
      if (session.address.toLowerCase() !== send.from.toLowerCase()) {
        throw new Error(`mismatch:${send.from}`);
      }
      await ensureSepolia(session.provider);
      const hash = send.call
        ? await sendCallFromWallet(session.provider, { from: send.from, call: send.call })
        : await sendFromWallet(session.provider, {
            from: send.from,
            asset: send.asset as "ETH" | "USDC",
            to: send.to,
            amount: BigInt(send.amount),
            usdcAddress: walletAsset("USDC")!.tokenAddress!,
          });
      const res = await api.post<{ send: SendView }>(`/api/beryva/sends/${send.sendId}/external`, { hash });
      if (onSent) {
        onBusy(false);
        onSent(res.send);
        return;
      }
      window.location.assign(res.send.transferId ? `/wallet/tx/${res.send.transferId}?sent=1` : "/wallet/history");
    } catch (err) {
      const text = err instanceof Error ? err.message : "";
      onError(
        text.startsWith("mismatch:")
          ? `That wallet isn't the one you picked. Open the wallet with ${send.from.slice(0, 8)}…${send.from.slice(-4)} and try again.`
          : err instanceof ApiError
            ? err.message
            : walletErrorMessage(err, "sent")
      );
      onBusy(false);
    } finally {
      await session?.done?.();
    }
  };

  if (busy) {
    return (
      <div role="status" className="flex flex-col items-center gap-3 py-6 text-center">
        <Spinner className="h-6 w-6" />
        <p className="font-medium text-text">{send.kind === "transfer" ? "Confirm the send in your wallet…" : "Confirm it in your wallet…"}</p>
        <p className="max-w-xs text-sm text-text-muted">
          {send.kind === "transfer" ? "Check that it shows the same address, amount and the Sepolia network." : "Check that it's for BitKorra Swap, with the same amount and the Sepolia network."}
        </p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {wallets === null ? (
        <Spinner className="h-5 w-5" label="Looking for browser wallets" />
      ) : (
        wallets.map((w) => (
          <Button key={w.id} variant="secondary" className="justify-start" onClick={() => void run(async () => ({ provider: w.provider, address: await requestAddress(w.provider) }))}>
            <Wallet className="h-5 w-5" aria-hidden="true" /> {w.name}
          </Button>
        ))
      )}
      {walletConnectProjectId && (
        <Button
          variant="secondary"
          className="justify-start"
          onClick={() =>
            void run(async () => {
              const theme = document.documentElement.classList.contains("dark") ? "dark" : "light";
              const phone = await connectPhoneWallet(walletConnectProjectId, theme, { send: true });
              return { provider: phone.provider, address: phone.address, done: phone.disconnect };
            })
          }
        >
          <Smartphone className="h-5 w-5" aria-hidden="true" /> Phone wallet (WalletConnect)
        </Button>
      )}
      {wallets?.length === 0 && !walletConnectProjectId && <p className="text-sm text-text-muted">No wallet found in this browser. Open BitKorra where your wallet is installed.</p>}
      <Button variant="ghost" className="self-start" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}
