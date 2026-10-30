"use client";

import { useId, useState } from "react";
import { Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { NeverAskForKeys, TestnetBadge } from "@/components/beryva/testnet";
import { useOpenBeryva } from "@/hooks/beryva/use-beryva";
import { ApiError } from "@/lib/api-client";

/**
 * Phase I-3: the first visit to the Wallet tab. A short step that says
 * plainly this is a test network with no real money, and asks the person
 * to agree before Beryva opens. The server records that they agreed, and
 * when.
 */
export function OpenBeryva({ again = false }: { again?: boolean }) {
  const checkboxId = useId();
  const [agreed, setAgreed] = useState(false);
  const open = useOpenBeryva();

  return (
    <div className="mx-auto flex w-full max-w-lg flex-col gap-4 px-4 py-6">
      <div className="flex items-center gap-3">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-surface-raised text-text">
          <Wallet className="h-6 w-6" aria-hidden="true" />
        </span>
        <div>
          <h1 className="font-display text-xl font-semibold text-text">Open your BitKorra wallet</h1>
          <TestnetBadge />
        </div>
      </div>
      {again && <p className="text-sm text-text">The test network notice changed. Read it and agree again to keep using BitKorra.</p>}

      <Card as="section" aria-labelledby={`${checkboxId}-title`} className="flex flex-col gap-3">
        <h2 id={`${checkboxId}-title`} className="font-medium text-text">
          Before you start
        </h2>
        <ul className="flex list-disc flex-col gap-2 pl-5 text-sm text-text">
          <li>BitKorra runs on test networks: Ethereum Sepolia, Solana devnet and Bitcoin signet. Nothing here has real money value.</li>
          <li>Test ETH, USDC, SOL and BTC are free from faucets. You can't buy, sell or cash them out.</li>
          <li>Never send real funds to an address you use here. They can be lost.</li>
          <li>You can link wallets you already own. BitKorra can't move anything from them: every action needs your wallet to sign.</li>
        </ul>
        <NeverAskForKeys />
        <label htmlFor={checkboxId} className="flex min-h-tap cursor-pointer items-start gap-3 text-sm text-text">
          <input id={checkboxId} type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-primary" />
          <span>I understand BitKorra uses test networks and nothing in it has real money value.</span>
        </label>
        {open.error && (
          <p role="alert" className="text-sm text-danger">
            {open.error instanceof ApiError ? open.error.message : "Couldn't open BitKorra. Try again."}
          </p>
        )}
        <Button onClick={() => open.mutate()} disabled={!agreed} loading={open.isPending} loadingText="Opening…" className="self-start">
          Open BitKorra
        </Button>
      </Card>
    </div>
  );
}
