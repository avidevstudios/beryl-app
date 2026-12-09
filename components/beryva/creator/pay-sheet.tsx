"use client";

import { useMemo, useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { TestnetBadge } from "@/components/beryva/testnet";
import { api, ApiError } from "@/lib/api-client";
import { newIdempotencyKey, useCreatorOptions, type PaidPostView, type PaymentView } from "@/hooks/beryva/use-creator";
import { sendEvmCallsFromWallet, sendSolanaFromWallet } from "@/lib/beryva/creator/external";
import { walletErrorMessage } from "@/lib/beryva/connect";
import { solanaWalletErrorMessage, SolanaWalletError } from "@/lib/wallet-auth/solana-wallet";
import { assetLabel, CHAIN_ASSETS, CHAIN_LABELS, NOTE_MAX, TIP_PRESETS, type CreatorAsset, type CreatorChain } from "@/lib/beryva/creator/config";
import type { TipTargetType } from "@/lib/beryva/creator/reference";
import { cn } from "@/lib/utils";
import { APP_BRAND } from "@/lib/brand";
import { BitKorraHandoff } from "@/components/beryva/creator/bitkorra-handoff";

/**
 * Phase W-2: the Tip sheet (and "Unlock for X" on a paid post). Pick the
 * network and coin, an amount (presets or your own) and an optional note,
 * then how to pay: the Beryva wallet (confirmed on the key page with the
 * Beryva lock) or your own Phantom or MetaMask. The money goes straight to
 * the creator's wallet. Money screens get solid surfaces, never glass.
 */
type PayWith = { kind: "beryva" } | { kind: "external"; address: string; source: "signin" | "linked" };

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export function PaySheet(props: { target: { type: TipTargetType; id: string }; mode: "tip" | "purchase"; paid?: PaidPostView | null; onClose: () => void }) {
  // Phase S-1: on Beryl, paying happens in BitKorra (its keys and lock live only there).
  if (APP_BRAND === "beryl") {
    return (
      <BitKorraHandoff
        title={props.mode === "tip" ? "Send a tip" : `Unlock for ${props.paid?.priceText ?? ""}`.trim()}
        action={props.mode === "tip" ? "tip" : "unlock"}
        target={props.target}
        onClose={props.onClose}
      />
    );
  }
  return <PaySheetBody {...props} />;
}

function PaySheetBody({
  target,
  mode,
  paid,
  onClose,
}: {
  target: { type: TipTargetType; id: string };
  mode: "tip" | "purchase";
  paid?: PaidPostView | null;
  onClose: () => void;
}) {
  const options = useCreatorOptions(target);
  const o = options.data?.options;
  const chains: CreatorChain[] = mode === "purchase" && paid ? [paid.chain] : (o?.chains ?? []);
  const [chain, setChain] = useState<CreatorChain | null>(null);
  const activeChain = chain ?? chains[0] ?? null;
  const [asset, setAsset] = useState<CreatorAsset | null>(null);
  const activeAsset: CreatorAsset | null = mode === "purchase" && paid ? paid.asset : (asset && activeChain && CHAIN_ASSETS[activeChain].includes(asset) ? asset : activeChain ? CHAIN_ASSETS[activeChain][0]! : null);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [payWith, setPayWith] = useState<PayWith | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ message: string; faucetUrl?: string } | null>(null);
  const [done, setDone] = useState<PaymentView | null>(null);
  const key = useMemo(() => newIdempotencyKey(), []);

  const wallets = useMemo(() => (o?.wallets ?? []).filter((w) => w.chain === activeChain), [o, activeChain]);
  const choices: PayWith[] = [...(o?.beryva ? [{ kind: "beryva" as const }] : []), ...wallets.map((w) => ({ kind: "external" as const, address: w.address, source: w.source }))];
  const chosen = payWith && choices.some((c) => c.kind === payWith.kind && (c.kind === "beryva" || (payWith.kind === "external" && c.address === payWith.address))) ? payWith : (choices[0] ?? null);

  const submit = async () => {
    if (!activeChain || !activeAsset || !chosen) return;
    setBusy("Getting it ready…");
    setError(null);
    try {
      const body = {
        kind: mode,
        target,
        ...(mode === "tip" ? { chain: activeChain, asset: activeAsset, amount: amount.trim(), note: note.trim() || undefined } : {}),
        method: chosen.kind,
        ...(chosen.kind === "external" ? { wallet: chosen.address } : {}),
        idempotencyKey: key,
      };
      const { payment } = await api.post<{ payment: PaymentView }>("/api/beryva/creator/payments", body);
      if (chosen.kind === "beryva") {
        const next = payment.steps.find((s) => s.status === "draft");
        window.location.assign(next ? `/wallet/keys/send/${next.sendId}` : `/wallet/creator/pay/${payment.paymentId}`);
        return;
      }
      setBusy("Confirm in your wallet…");
      let hash: string;
      if (payment.external?.solMessage) hash = await sendSolanaFromWallet(chosen.address, payment.external.solMessage);
      else {
        const calls = payment.external?.evmCalls ?? [];
        hash = await sendEvmCallsFromWallet(chosen.address, calls, (n) => setBusy(calls.length > 1 && n === 0 ? "Step 1 of 2: allow the USDC in your wallet…" : calls.length > 1 ? "Step 2 of 2: confirm the payment in your wallet…" : "Confirm in your wallet…"));
      }
      setBusy("Checking it on the network…");
      const res = await api.post<{ payment: PaymentView }>(`/api/beryva/creator/payments/${payment.paymentId}/external`, { hash });
      setDone(res.payment);
    } catch (err) {
      if (err instanceof ApiError) setError({ message: err.message, faucetUrl: typeof err.details?.faucetUrl === "string" ? err.details.faucetUrl : undefined });
      else if (err instanceof SolanaWalletError || (chosen.kind === "external" && activeChain === "solana")) setError({ message: solanaWalletErrorMessage(err) });
      else setError({ message: walletErrorMessage(err, "sent") });
    } finally {
      setBusy(null);
    }
  };

  const title = mode === "tip" ? `Tip ${o?.creator.name ?? ""}`.trim() : `Unlock for ${paid?.priceText ?? ""}`.trim();
  const loadError = options.error instanceof ApiError ? options.error.message : options.error ? "Couldn't load this. Try again." : null;

  return (
    <Dialog title={title} onClose={onClose}>
      <div className="flex flex-col gap-4 p-4">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm text-text-muted">{mode === "tip" ? "Goes straight to the creator's wallet." : "Paid straight to the creator. The post opens once the network confirms it."}</p>
          <TestnetBadge />
        </div>
        {loadError && (
          <p role="alert" className="text-sm text-danger">
            {loadError}
          </p>
        )}
        {done ? (
          <DoneView payment={done} onClose={onClose} />
        ) : o && chains.length === 0 ? (
          <p className="text-sm text-text">{o.creator.name} hasn&apos;t set up a wallet to receive tips yet.</p>
        ) : o && activeChain && activeAsset ? (
          <>
            {mode === "tip" && (
              <>
                <Choice
                  label="Network"
                  value={activeChain}
                  options={chains.map((c) => ({ value: c, label: CHAIN_LABELS[c] }))}
                  onChange={(v) => {
                    setChain(v as CreatorChain);
                    setPayWith(null);
                  }}
                />
                <Choice label="Coin" value={activeAsset} options={CHAIN_ASSETS[activeChain].map((a) => ({ value: a, label: assetLabel(activeChain, a) }))} onChange={(v) => setAsset(v as CreatorAsset)} />
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap gap-2" role="group" aria-label="Amount presets">
                    {TIP_PRESETS[activeAsset].map((p) => (
                      <Button key={p} type="button" size="sm" variant={amount === p ? "primary" : "secondary"} onClick={() => setAmount(p)}>
                        {p} {activeAsset}
                      </Button>
                    ))}
                  </div>
                  <Field label={`Amount (${assetLabel(activeChain, activeAsset)})`}>{(p) => <Input {...p} inputMode="decimal" mono value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />}</Field>
                </div>
                <Field label="Note (optional)" hint={`Only the creator sees it. Never on chain. ${note.length}/${NOTE_MAX}`}>
                  {(p) => <Input {...p} value={note} maxLength={NOTE_MAX} onChange={(e) => setNote(e.target.value)} />}
                </Field>
              </>
            )}
            {mode === "purchase" && paid && (
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                <dt className="text-text-muted">Price</dt>
                <dd className="font-medium text-text">{paid.priceText}</dd>
                <dt className="text-text-muted">Network</dt>
                <dd className="text-text">{paid.chainLabel}</dd>
              </dl>
            )}
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium text-text">Pay with</legend>
              {choices.length === 0 && (
                <p className="text-sm text-text-muted">
                  Set up your BitKorra wallet, or add a {activeChain === "solana" ? "Solana" : "Ethereum"} wallet in Settings, Sign-in.
                </p>
              )}
              {choices.map((c) => {
                const id = c.kind === "beryva" ? "beryva" : c.address;
                const selected = chosen && (chosen.kind === "beryva" ? c.kind === "beryva" : c.kind === "external" && c.address === chosen.address);
                return (
                  <label key={id} className={cn("flex min-h-11 cursor-pointer items-center gap-3 rounded border-hairline px-3", selected ? "border-accent" : "border-border")}>
                    <input type="radio" name="pay-with" checked={Boolean(selected)} onChange={() => setPayWith(c)} />
                    <span className="text-sm text-text">
                      {c.kind === "beryva" ? "BitKorra wallet" : `${activeChain === "solana" ? "Solana wallet" : "Ethereum wallet"} ${short(c.address)}`}
                      {c.kind === "beryva" && <span className="block text-xs text-text-muted">Confirm with your BitKorra lock</span>}
                      {c.kind === "external" && <span className="block text-xs text-text-muted">{c.source === "linked" ? "Linked wallet" : "Sign-in wallet"}, confirm in that wallet</span>}
                    </span>
                  </label>
                );
              })}
            </fieldset>
            {error && (
              <Notice tone="warning" title="That didn't go through">
                {error.message}{" "}
                {error.faucetUrl && (
                  <a href={error.faucetUrl} target="_blank" rel="noreferrer" className="font-medium text-accent-text underline">
                    Open the faucet
                  </a>
                )}
              </Notice>
            )}
            <Button size="lg" onClick={() => void submit()} loading={busy !== null} loadingText={busy ?? undefined} disabled={!chosen || (mode === "tip" && !amount.trim())}>
              {mode === "tip" ? "Review tip" : `Unlock for ${paid?.priceText ?? ""}`}
            </Button>
            <p className="text-xs text-text-muted">Test network: nothing here has real money value.</p>
          </>
        ) : (
          !loadError && <p className="text-sm text-text-muted">Loading…</p>
        )}
      </div>
    </Dialog>
  );
}

function Choice({ label, value, options, onChange }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-text">{label}</span>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={label}>
        {options.map((op) => (
          <Button key={op.value} type="button" size="sm" role="radio" aria-checked={value === op.value} variant={value === op.value ? "primary" : "secondary"} onClick={() => onChange(op.value)}>
            {op.label}
          </Button>
        ))}
      </div>
    </div>
  );
}

function DoneView({ payment, onClose }: { payment: PaymentView; onClose: () => void }) {
  const text =
    payment.status === "confirmed"
      ? payment.kind === "tip"
        ? `Your tip of ${payment.amountText} went through.`
        : "Unlocked. The post opens now."
      : payment.status === "failed"
        ? "The network didn't accept it. Check your wallet's activity."
        : "Sent. It's waiting for the network to confirm it.";
  return (
    <div className="flex flex-col gap-3">
      <p role="status" className="text-sm text-text">
        {text}
      </p>
      <div className="flex flex-wrap gap-2">
        <a href={`/wallet/creator/pay/${payment.paymentId}`} className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-border-control bg-surface px-5 text-sm font-bold text-text hover:bg-surface-raised">
          Open receipt
        </a>
        <Button
          variant="ghost"
          onClick={() => {
            onClose();
            if (payment.kind === "purchase" && payment.status === "confirmed") window.location.reload();
          }}
        >
          Done
        </Button>
      </div>
    </div>
  );
}
