"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import type { P2pWallets } from "@/hooks/beryva/use-p2p";
import type { P2pChain } from "@/lib/beryva/p2p/config";
import { cn } from "@/lib/utils";

/** Phase I-8: pieces shared by the P2P screens. */
export const CHAIN_NAME: Record<P2pChain, string> = { solana: "Solana devnet", sepolia: "Ethereum Sepolia" };
export const METHOD_NAME = { bank: "Bank transfer", naira_balance: "BitKorra naira balance" } as const;

export const STATUS_TEXT: Record<string, string> = {
  awaiting_escrow: "Waiting for the seller to lock the crypto",
  escrowed: "Crypto locked. Waiting for the buyer to pay",
  paid: "Buyer says paid. Waiting for the seller to release",
  disputed: "In dispute. BitKorra is reviewing it",
  released: "Done. The crypto was released to the buyer",
  refunded: "Returned to the seller after the payment window",
  cancelled: "Cancelled",
  resolved_buyer: "Resolved by BitKorra for the buyer",
  resolved_seller: "Resolved by BitKorra for the seller",
  expired: "Expired. The crypto was never locked",
};

export type TradeWallet = { source: "beryva" } | { source: "external"; address: string; kind: "signin" | "linked" };

export function walletChoices(w: P2pWallets | undefined, chain: P2pChain): TradeWallet[] {
  return [
    ...(w?.beryva ? [{ source: "beryva" as const }] : []),
    ...(w?.wallets ?? []).filter((x) => x.chain === chain).map((x) => ({ source: "external" as const, address: x.address, kind: x.source })),
  ];
}

export const walletKey = (w: TradeWallet) => (w.source === "beryva" ? "beryva" : w.address);

export function WalletPicker({ choices, value, onChange }: { choices: TradeWallet[]; value: TradeWallet | null; onChange: (w: TradeWallet) => void }) {
  if (choices.length === 0) return <p className="text-sm text-text-muted">You don&apos;t have a wallet on this network yet. Set up your BitKorra wallet or link one.</p>;
  return (
    <div role="radiogroup" aria-label="Wallet" className="flex flex-col gap-2">
      {choices.map((c) => {
        const selected = value !== null && walletKey(value) === walletKey(c);
        return (
          <button
            key={walletKey(c)}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(c)}
            className={cn("min-h-tap rounded border-hairline px-3 py-2 text-left text-sm", selected ? "border-accent bg-surface-raised text-text ring-1 ring-accent" : "border-border text-text")}
          >
            {c.source === "beryva" ? (
              "Your BitKorra wallet"
            ) : (
              <>
                <code className="break-all font-mono">{c.address}</code>
                <span className="block text-xs text-text-muted">{c.kind === "linked" ? "Linked wallet" : "Sign-in wallet"}, confirm in that wallet</span>
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** "12:04 left", ticking every second; "0:00" once it's over. */
export function Countdown({ until, label }: { until: string; label: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, []);
  const left = Math.max(0, Math.floor((new Date(until).getTime() - now) / 1000));
  const text = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  return (
    <p className="text-sm text-text" aria-live="off">
      {label}: <span className={cn("font-mono font-medium", left < 120 && "text-danger")}>{text}</span>
    </p>
  );
}

export function Pick<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[13px] text-text-2">{label}</span>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            onClick={() => onChange(o.value)}
            className={cn(
              "tap-target h-9 rounded-full px-3.5 text-[13px] font-semibold transition-colors duration-fast",
              value === o.value ? "bg-light text-on-accent" : "border border-line/[0.16] bg-surface text-text hover:bg-surface-raised"
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}
