"use client";

import { useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowLeft } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { SkeletonList } from "@/components/ui/skeleton";
import { TestnetBadge } from "@/components/beryva/testnet";
import { ExplorerLink, ReviewList, ReviewRow } from "@/components/beryva/send/parts";
import { CHAIN_NAME, Countdown, METHOD_NAME, STATUS_TEXT } from "@/components/beryva/p2p/parts";
import { useOrder, useOrderChat, useOrderProof, type OrderView } from "@/hooks/beryva/use-p2p";
import { newIdempotencyKey } from "@/hooks/beryva/use-creator";
import { sendEvmCallsFromWallet, sendSolanaFromWallet } from "@/lib/beryva/creator/external";
import { walletErrorMessage } from "@/lib/beryva/connect";
import { solanaWalletErrorMessage, SolanaWalletError } from "@/lib/wallet-auth/solana-wallet";
import { api, ApiError } from "@/lib/api-client";
import { CHAT_MAX, NEVER_RELEASE_EARLY } from "@/lib/beryva/p2p/config";
import { cn } from "@/lib/utils";

/**
 * Phase I-8: one P2P order. The timer, the next step for this side, the
 * seller's bank details (once the crypto is locked), the chat, proof of
 * payment (only the two sides see it) and the rating at the end.
 */
type Step = "fund" | "mark_paid" | "dispute" | "release" | "refund" | "cancel";

const STEP_LABEL: Record<Step, string> = {
  fund: "Lock the crypto in escrow",
  mark_paid: "I've paid",
  dispute: "Open a dispute",
  release: "Release the crypto",
  refund: "Take the crypto back",
  cancel: "Cancel the order",
};

const CONFIRM: Partial<Record<Step, { title: string; text: string; destructive?: boolean }>> = {
  mark_paid: { title: "Have you paid?", text: "Only mark it paid after the naira has left your account. Marking it paid when you haven't is fraud and gets your account closed." },
  release: { title: "Release the crypto?", text: `${NEVER_RELEASE_EARLY} Releasing can't be undone.`, destructive: true },
  cancel: { title: "Cancel the order?", text: "The crypto goes back to the seller. Only cancel if you haven't paid.", destructive: true },
  dispute: { title: "Open a dispute?", text: "BitKorra reviews the chat, the proof and the network, then decides. Add your proof of payment in the order." },
};

export function OrderScreen({ orderId }: { orderId: string }) {
  const q = useOrder(orderId);
  const o = q.data?.order;
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 py-6">
      <div className="flex items-center gap-2">
        <a href="/wallet/p2p" className="inline-flex min-h-tap items-center gap-1.5 rounded text-sm font-medium text-text hover:underline">
          <ArrowLeft className="h-5 w-5" aria-hidden="true" /> P2P
        </a>
        <span className="flex-1" />
        <TestnetBadge />
      </div>
      {q.isLoading ? (
        <SkeletonList rows={3} label="Loading the order" />
      ) : !o ? (
        <Notice tone="warning" title="Couldn't load this order">
          {q.error instanceof ApiError ? q.error.message : "Try again in a minute."}
        </Notice>
      ) : (
        <Order o={o} />
      )}
    </div>
  );
}

function Order({ o }: { o: OrderView }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<Step | null>(null);
  const keys = useMemo(() => new Map<string, string>(), []);
  const keyFor = (k: string) => {
    if (!keys.has(k)) keys.set(k, newIdempotencyKey());
    return keys.get(k)!;
  };
  const refresh = () => qc.invalidateQueries({ queryKey: ["beryva", "p2p"] });
  const open = o.status === "awaiting_escrow" || o.status === "escrowed" || o.status === "paid" || o.status === "disputed";
  const nextDraft = o.steps.find((s) => s.status === "draft");
  const moving = o.steps.some((s) => s.status === "pending" || s.status === "broadcasting");
  const steps = o.actions.filter((a): a is Step => a in STEP_LABEL);

  const run = async (step: Step) => {
    setConfirming(null);
    setError(null);
    setBusy("Getting it ready…");
    try {
      const res = await api.post<{ step: { sendIds: string[]; external: { solMessage?: string; evmCalls?: { to: string; data: string; value: string }[] } | null } }>(`/api/beryva/p2p/orders/${o.orderId}/step`, {
        action: step,
        idempotencyKey: keyFor(`${step}:${o.status}`),
      });
      if (res.step.sendIds.length) {
        window.location.assign(`/wallet/keys/send/${res.step.sendIds[0]}`);
        return;
      }
      const ext = res.step.external;
      setBusy("Confirm in your wallet…");
      let hash: string;
      if (ext?.solMessage) hash = await sendSolanaFromWallet(o.myAddress, ext.solMessage);
      else {
        const calls = ext?.evmCalls ?? [];
        hash = await sendEvmCallsFromWallet(o.myAddress, calls, (n) => setBusy(calls.length > 1 && n === 0 ? "Step 1 of 2: allow the USDC in your wallet…" : calls.length > 1 ? "Step 2 of 2: confirm in your wallet…" : "Confirm in your wallet…"));
      }
      setBusy("Checking it on the network…");
      await api.post(`/api/beryva/p2p/orders/${o.orderId}/external`, { hash });
      await refresh();
    } catch (err) {
      if (err instanceof ApiError) setError(err.message);
      else if (err instanceof SolanaWalletError || o.chain === "solana") setError(solanaWalletErrorMessage(err));
      else setError(walletErrorMessage(err, "sent"));
    } finally {
      setBusy(null);
    }
  };

  const simple = async (path: string, body: unknown, after?: (r: Record<string, unknown>) => void) => {
    setError(null);
    setBusy("One moment…");
    try {
      const r = await api.post<Record<string, unknown>>(path, body);
      if (after) after(r);
      else await refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "That didn't work. Try again.");
    } finally {
      setBusy(null);
    }
  };

  const seller = o.role === "seller";
  return (
    <>
      <h1 className="font-display text-xl font-semibold text-text">
        {seller ? "Sell" : "Buy"} {o.amountText}
      </h1>
      <Card className="flex flex-col gap-3" aria-live="polite">
        <p className="text-sm font-medium text-text">{STATUS_TEXT[o.status] ?? o.status}</p>
        {o.status === "awaiting_escrow" && <Countdown until={o.fundBy} label={seller ? "Lock the crypto within" : "The seller locks the crypto within"} />}
        {(o.status === "escrowed" || o.status === "paid") && o.deadline && <Countdown until={o.deadline} label={o.status === "escrowed" ? "Pay within" : "Payment window"} />}
        {nextDraft && (
          <>
            <p className="text-sm text-text">{nextDraft.action === "approve" ? "Step 1 of 2: allow exactly this much test USDC for the escrow." : "Confirm the next step with your BitKorra lock."}</p>
            <a href={`/wallet/keys/send/${nextDraft.sendId}`} className="inline-flex h-11 items-center self-start rounded bg-accent px-4 text-sm font-medium text-on-accent hover:bg-accent-hover">
              Continue
            </a>
          </>
        )}
        {!nextDraft && moving && <p className="text-sm text-text">Waiting for the network…</p>}
        {busy && <p className="text-sm text-text">{busy}</p>}
        {error && <Notice tone="warning">{error}</Notice>}
        {seller && o.status === "paid" && <Notice tone="warning" title="Check before you release">{NEVER_RELEASE_EARLY}</Notice>}
        {!seller && o.status === "escrowed" && o.method === "bank" && <Notice>Pay from an account in your own name. Don&apos;t write crypto words in the transfer note.</Notice>}
        {!busy && (
          <div className="flex flex-wrap gap-2">
            {o.actions.includes("pay_naira") && (
              <Button onClick={() => simple(`/api/beryva/p2p/orders/${o.orderId}/pay-naira`, { idempotencyKey: keyFor("naira") }, (r) => window.location.assign(`/wallet/keys/naira/${String(r.opId)}`))}>
                Pay {o.nairaText} from your naira balance
              </Button>
            )}
            {steps.map((s) => (
              <Button key={s} variant={s === "release" || s === "fund" || s === "mark_paid" ? "primary" : s === "cancel" ? "destructive" : "secondary"} onClick={() => (CONFIRM[s] ? setConfirming(s) : run(s))}>
                {STEP_LABEL[s]}
              </Button>
            ))}
            {o.actions.includes("cancel_unfunded") && (
              <Button variant="ghost" onClick={() => simple(`/api/beryva/p2p/orders/${o.orderId}/cancel`, {})}>
                Cancel the order
              </Button>
            )}
          </div>
        )}
        {o.disputeRef && <p className="text-sm text-text-muted">Case {o.disputeRef}. BitKorra will message you here.</p>}
        {o.actions.includes("rate") && !o.rated && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-text">How was trading with {o.counterparty.name}?</span>
            <Button size="sm" variant="secondary" onClick={() => simple(`/api/beryva/p2p/orders/${o.orderId}/rate`, { good: true })}>
              Good
            </Button>
            <Button size="sm" variant="secondary" onClick={() => simple(`/api/beryva/p2p/orders/${o.orderId}/rate`, { good: false })}>
              Not good
            </Button>
          </div>
        )}
      </Card>
      <ReviewList>
        <ReviewRow label="Amount" large>
          {o.amountText}
        </ReviewRow>
        <ReviewRow label="Naira">{o.nairaText}</ReviewRow>
        <ReviewRow label="Pay by">{METHOD_NAME[o.method]}{o.method === "naira_balance" && o.nairaPaid && ", paid"}</ReviewRow>
        {o.bank && (
          <ReviewRow label="Seller's bank">
            <span className="flex flex-col">
              <span>{o.bank.bankName}</span>
              <span className="font-mono">{o.bank.accountNumber}</span>
              <span>{o.bank.accountName} (verified name)</span>
            </span>
          </ReviewRow>
        )}
        <ReviewRow label={seller ? "Buyer" : "Seller"}>
          {o.counterparty.name} (@{o.counterparty.username}), {o.counterparty.stats.orders} orders
          {o.counterparty.stats.completionPercent !== null && `, ${o.counterparty.stats.completionPercent}% completed`}
        </ReviewRow>
        <ReviewRow label="Network">{CHAIN_NAME[o.chain]}</ReviewRow>
        <ReviewRow label="Your wallet">
          <code className="break-all font-mono text-sm">{o.myAddress}</code>
        </ReviewRow>
        <ReviewRow label="Order">{o.ref}</ReviewRow>
        {o.terms && <ReviewRow label="Terms">{o.terms}</ReviewRow>}
      </ReviewList>
      {o.txs.map((t) => (
        <ExplorerLink key={t.hash + t.step} href={t.url} name={o.chain === "solana" ? "Solana Explorer" : "Etherscan"}>
          {t.step}: view on {o.chain === "solana" ? "Solana Explorer" : "Etherscan"}
        </ExplorerLink>
      ))}
      <Proof orderId={o.orderId} canAdd={open} />
      <Chat orderId={o.orderId} live={open} />
      {confirming && CONFIRM[confirming] && (
        <Dialog
          title={CONFIRM[confirming]!.title}
          role="alertdialog"
          onClose={() => setConfirming(null)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirming(null)}>
                Not yet
              </Button>
              <Button variant={CONFIRM[confirming]!.destructive ? "destructive" : "primary"} onClick={() => run(confirming)}>
                {STEP_LABEL[confirming]}
              </Button>
            </>
          }
        >
          <p className="text-sm text-text">{CONFIRM[confirming]!.text}</p>
        </Dialog>
      )}
    </>
  );
}

function Proof({ orderId, canAdd }: { orderId: string; canAdd: boolean }) {
  const q = useOrderProof(orderId);
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const upload = async (file: File) => {
    setBusy(true);
    setError(null);
    const form = new FormData();
    form.append("file", file);
    try {
      const res = await fetch(`/api/beryva/p2p/orders/${orderId}/proof`, { method: "POST", body: form, credentials: "include" });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        throw new Error(body.error?.message ?? "Couldn't add the file.");
      }
      await qc.invalidateQueries({ queryKey: ["beryva", "p2p"] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't add the file.");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };
  const items = q.data?.items ?? [];
  return (
    <section aria-labelledby="proof-title" className="flex flex-col gap-2">
      <h2 id="proof-title" className="font-medium text-text">
        Proof of payment
      </h2>
      <p className="text-sm text-text-muted">Only you, the other side and, in a dispute, BitKorra&apos;s reviewers can see these files.</p>
      {items.map((p) => (
        <a key={p.proofId} href={`/api/beryva/p2p/orders/${orderId}/proof/${p.proofId}`} className="text-sm text-accent-text hover:underline">
          {p.fileName} ({Math.ceil(p.size / 1024)} KB{p.mine ? ", yours" : ""})
        </a>
      ))}
      {canAdd && (
        <>
          <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,application/pdf" className="sr-only" aria-label="Add proof" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
          <Button size="sm" variant="secondary" className="self-start" loading={busy} loadingText="Adding…" onClick={() => input.current?.click()}>
            Add a screenshot or PDF
          </Button>
        </>
      )}
      {error && <Notice tone="warning">{error}</Notice>}
    </section>
  );
}

function Chat({ orderId, live }: { orderId: string; live: boolean }) {
  const q = useOrderChat(orderId, live);
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    setError(null);
    try {
      await api.post(`/api/beryva/p2p/orders/${orderId}/chat`, { text: text.trim() });
      setText("");
      await qc.invalidateQueries({ queryKey: ["beryva", "p2p", "chat", orderId] });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't send it.");
    }
  };
  return (
    <section aria-labelledby="chat-title" className="flex flex-col gap-2">
      <h2 id="chat-title" className="font-medium text-text">
        Order chat
      </h2>
      <div className="flex max-h-96 flex-col gap-2 overflow-y-auto rounded-card border-hairline border-border bg-surface p-3" aria-live="polite">
        {(q.data?.chat.messages ?? []).map((m) => (
          <p
            key={m.id}
            className={cn(
              "max-w-[85%] whitespace-pre-line rounded px-3 py-2 text-sm",
              m.system ? "self-center bg-transparent text-center text-xs text-text-muted" : m.mine ? "self-end bg-accent text-on-accent" : "self-start bg-surface-raised text-text"
            )}
          >
            {m.text}
          </p>
        ))}
      </div>
      {live && (
        <form onSubmit={send} className="flex gap-2">
          <Input aria-label="Message" value={text} maxLength={CHAT_MAX} onChange={(e) => setText(e.target.value)} placeholder="Write a message" className="flex-1" />
          <Button type="submit" disabled={!text.trim()}>
            Send
          </Button>
        </form>
      )}
      <p className="text-xs text-text-muted">Keep the conversation here. BitKorra never asks you to release early or to trade outside the order.</p>
      {error && <Notice tone="warning">{error}</Notice>}
    </section>
  );
}
