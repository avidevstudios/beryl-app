"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { TestnetBadge } from "@/components/beryva/testnet";
import { api, ApiError } from "@/lib/api-client";
import { newIdempotencyKey, type PaidPostView, type PaymentOptionsView } from "@/hooks/beryva/use-creator";
import { sendEvmCallsFromWallet, sendSolanaFromWallet } from "@/lib/beryva/creator/external";
import { walletErrorMessage } from "@/lib/beryva/connect";
import { solanaWalletErrorMessage } from "@/lib/wallet-auth/solana-wallet";
import { assetLabel, CHAIN_ASSETS, CHAIN_LABELS, type CreatorAsset, type CreatorChain } from "@/lib/beryva/creator/config";
import type { PaidPostType } from "@/lib/beryva/creator/reference";
import { cn } from "@/lib/utils";
import { APP_BRAND } from "@/lib/brand";
import { BitKorraHandoff } from "@/components/beryva/creator/bitkorra-handoff";

/**
 * Phase W-2: the author turns a post into a paid post. Pick the network,
 * coin and price, and the wallet that receives the money (it registers the
 * price on chain). Before anything happens the sheet says what changes:
 * the full photos or video leave public storage for encrypted IPFS, and a
 * blurred preview stays. Money screens: solid surfaces.
 */
interface Step {
  paidPost: PaidPostView;
  sendId: string | null;
  external: { solMessage?: string; evmCall?: { to: string; data: string; value: string } } | null;
}

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export function MakePaidSheet(props: { postType: PaidPostType; postId: string; onClose: () => void }) {
  // Phase S-1: on Beryl, registering the price on chain happens in BitKorra.
  if (APP_BRAND === "beryl") {
    return <BitKorraHandoff title="Make this a paid post" action="paid" target={{ type: props.postType, id: props.postId }} onClose={props.onClose} />;
  }
  return <MakePaidSheetBody {...props} />;
}

function MakePaidSheetBody({ postType, postId, onClose }: { postType: PaidPostType; postId: string; onClose: () => void }) {
  const mine = useQuery({ queryKey: ["beryva", "creator", "wallets"], queryFn: () => api.get<{ beryva: boolean; wallets: PaymentOptionsView["wallets"] }>("/api/beryva/creator/wallets"), retry: false });
  const [chain, setChain] = useState<CreatorChain>("solana");
  const [asset, setAsset] = useState<CreatorAsset>("SOL");
  const [price, setPrice] = useState("");
  const [wallet, setWallet] = useState<string>("beryva");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<PaidPostView | null>(null);
  const key = useMemo(() => newIdempotencyKey(), []);
  const choices = [...(mine.data?.beryva ? ["beryva"] : []), ...(mine.data?.wallets ?? []).filter((w) => w.chain === chain).map((w) => w.address)];
  const chosen = choices.includes(wallet) ? wallet : (choices[0] ?? null);
  const coin = CHAIN_ASSETS[chain].includes(asset) ? asset : CHAIN_ASSETS[chain][0]!;

  const submit = async () => {
    if (!chosen) return;
    setBusy("Encrypting and saving to IPFS…");
    setError(null);
    try {
      const external = chosen !== "beryva";
      const { step } = await api.post<{ step: Step }>("/api/beryva/creator/paid-posts", {
        postType,
        postId,
        chain,
        asset: coin,
        price: price.trim(),
        method: external ? "external" : "beryva",
        ...(external ? { wallet: chosen } : {}),
        idempotencyKey: key,
      });
      if (step.sendId) {
        window.location.assign(`/wallet/keys/send/${step.sendId}`);
        return;
      }
      if (step.external) {
        setBusy("Confirm in your wallet…");
        const hash = step.external.solMessage ? await sendSolanaFromWallet(chosen, step.external.solMessage) : await sendEvmCallsFromWallet(chosen, [step.external.evmCall!]);
        setBusy("Checking it on the network…");
        const res = await api.post<{ paidPost: PaidPostView }>(`/api/beryva/creator/paid-posts/${step.paidPost.paidPostId}/external`, { hash });
        setDone(res.paidPost);
        return;
      }
      setDone(step.paidPost);
    } catch (err) {
      if (err instanceof ApiError) setError(err.message);
      else setError(chain === "solana" ? solanaWalletErrorMessage(err) : walletErrorMessage(err, "sent"));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog title="Make this a paid post" onClose={onClose}>
      <div className="flex flex-col gap-4 p-4">
        <div className="flex justify-end">
          <TestnetBadge />
        </div>
        {done ? (
          <div className="flex flex-col gap-3">
            <p role="status" className="text-sm text-text">
              {done.status === "active" ? `It's on sale for ${done.priceText}.` : "Sent. It goes on sale once the network confirms it."}
            </p>
            <a href="/wallet/creator" className="inline-flex h-11 items-center justify-center gap-2 self-start rounded-full border border-border-control bg-surface px-5 text-sm font-bold text-text hover:bg-surface-raised">
              Open your creator page
            </a>
          </div>
        ) : (
          <>
            <Notice tone="warning" title="What changes">
              The full photos or video leave public storage and are kept encrypted on IPFS. People see a blurred preview until they buy. If this post was public before,
              copies people already saved can&apos;t be taken back.
            </Notice>
            <Pick label="Network" value={chain} options={(["solana", "sepolia"] as CreatorChain[]).map((c) => ({ value: c, label: CHAIN_LABELS[c] }))} onChange={(v) => setChain(v as CreatorChain)} />
            <Pick label="Coin" value={coin} options={CHAIN_ASSETS[chain].map((a) => ({ value: a, label: assetLabel(chain, a) }))} onChange={(v) => setAsset(v as CreatorAsset)} />
            <Field label={`Price (${assetLabel(chain, coin)})`}>{(p) => <Input {...p} inputMode="decimal" mono value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0.00" />}</Field>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium text-text">Money goes to</legend>
              {choices.length === 0 && <p className="text-sm text-text-muted">Set up your BitKorra wallet, or add a {chain === "solana" ? "Solana" : "Ethereum"} wallet in Settings, Sign-in.</p>}
              {choices.map((c) => (
                <label key={c} className={cn("flex min-h-11 cursor-pointer items-center gap-3 rounded border-hairline px-3", chosen === c ? "border-accent" : "border-border")}>
                  <input type="radio" name="paid-wallet" checked={chosen === c} onChange={() => setWallet(c)} />
                  <span className="text-sm text-text">{c === "beryva" ? "Your BitKorra wallet" : `Your wallet ${short(c)}`}</span>
                </label>
              ))}
            </fieldset>
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            <Button size="lg" onClick={() => void submit()} loading={busy !== null} loadingText={busy ?? undefined} disabled={!chosen || !price.trim()}>
              Make it paid
            </Button>
          </>
        )}
      </div>
    </Dialog>
  );
}

function Pick({ label, value, options, onChange }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-text">{label}</span>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <Button key={o.value} type="button" size="sm" role="radio" aria-checked={value === o.value} variant={value === o.value ? "primary" : "secondary"} onClick={() => onChange(o.value)}>
            {o.label}
          </Button>
        ))}
      </div>
    </div>
  );
}
