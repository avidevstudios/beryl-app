"use client";

import { useMemo, useRef, useState, type FormEvent } from "react";
import { Check, MessageCircle, ShieldCheck } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { TopBar, backButtonClass } from "@/components/ui/top-bar";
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
 *
 * Phase UI: the P2POrder design (docs/design/new-ui/bitkorra/P2POrder.html):
 * the summary card, the escrow note, the step tracker, the seller's bank
 * card, then the main action with Cancel and Dispute under it.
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

/** How many of the four tracker steps are done for each order status. */
const DONE_STEPS: Record<string, number> = {
  awaiting_escrow: 1,
  escrowed: 2,
  paid: 3,
  disputed: 3,
  released: 4,
  resolved_buyer: 4,
  refunded: 2,
  resolved_seller: 2,
  cancelled: 1,
  expired: 1,
};

export function OrderScreen({ orderId }: { orderId: string }) {
  const q = useOrder(orderId);
  const o = q.data?.order;
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-5 pb-6 pt-6">
      <TopBar title={o ? `Order ${o.ref}` : "Order"} backHref="/wallet/p2p" backLabel="Back to P2P" />
      <p className="-mt-1 flex flex-wrap gap-2">
        <TestnetBadge />
      </p>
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
  const primary = steps.filter((st) => st !== "cancel" && st !== "dispute");
  const fundTx = o.txs.find((t) => t.step === "fund");
  const releaseTx = o.txs.find((t) => t.step === "release");
  const at = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const shortHash = (h: string) => (h.length > 12 ? `${h.slice(0, 6)}…${h.slice(-4)}` : h);
  const done = DONE_STEPS[o.status] ?? 1;
  const ended = !open;
  const track = [
    { title: "Order opened", sub: at(o.createdAt) },
    { title: "Crypto locked in escrow", sub: fundTx ? `${at(fundTx.at)} · tx ${shortHash(fundTx.hash)}` : seller ? "You lock it from your wallet" : "The seller locks it" },
    { title: seller ? "Buyer pays you" : "Pay the seller", sub: `${o.nairaText} by ${METHOD_NAME[o.method].toLowerCase()}` },
    { title: seller ? "You release the crypto" : "Seller releases the crypto", sub: releaseTx ? `${at(releaseTx.at)} · tx ${shortHash(releaseTx.hash)}` : "" },
  ];
  return (
    <>
      <section aria-labelledby="order-summary" className="rounded-card border border-border bg-surface p-4">
        <h2 id="order-summary" className="sr-only">
          {seller ? "Sell" : "Buy"} {o.amountText}
        </h2>
        <div className="flex items-baseline justify-between gap-3">
          <span>
            <span className="block text-xs text-text-muted">{seller ? "You sell" : "You buy"}</span>
            <span className="block text-2xl font-extrabold tabular-nums text-text">{o.amountText}</span>
          </span>
          <span className="text-right">
            <span className="block text-xs text-text-muted">{seller ? "You get" : "You pay"}</span>
            <span className="block text-lg font-bold tabular-nums text-text">{o.nairaText}</span>
          </span>
        </div>
        <div className="mt-3 flex items-center gap-2.5">
          <Avatar name={o.counterparty.name} size="sm" />
          <span className="min-w-0 flex-1 text-[13px] text-text">
            <span className="block truncate">
              {o.counterparty.name} <span className="text-text-muted">@{o.counterparty.username}</span>
            </span>
            <span className="block text-[11px] text-text-muted">
              {o.counterparty.stats.orders} orders
              {o.counterparty.stats.completionPercent !== null && ` · ${o.counterparty.stats.completionPercent}% completed`}
            </span>
          </span>
          <a href="#order-chat" aria-label="Order chat" className={backButtonClass}>
            <MessageCircle className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
          </a>
        </div>
      </section>

      {(o.status === "escrowed" || o.status === "paid") && (
        <p className="flex gap-2.5 rounded-md border border-accent/30 bg-accent/8 px-3.5 py-3 text-xs leading-normal text-light">
          <ShieldCheck className="mt-px h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
          <span>
            {o.amountText} is locked in escrow on {CHAIN_NAME[o.chain]}.{" "}
            {seller ? "Release it only once the naira is in your account." : `It's released to you when ${o.counterparty.name} confirms your payment.`}
          </span>
        </p>
      )}

      <ol aria-label="Order steps" className="flex flex-col gap-3.5">
        {track.map((st, i) => {
          const isDone = i < done;
          const current = !ended && i === done;
          return (
            <li key={st.title} className="flex gap-3" aria-current={current ? "step" : undefined}>
              <span
                aria-hidden="true"
                className={cn(
                  "flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full",
                  isDone ? "bg-accent text-on-accent" : current ? "border-2 border-accent" : "border-2 border-[#3a5560]"
                )}
              >
                {isDone && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
              </span>
              <span className="min-w-0">
                <span className={cn("block text-sm font-semibold", isDone || current ? "text-text" : "text-text-muted")}>
                  {st.title}
                  <span className="sr-only">{isDone ? ", done" : current ? ", now" : ""}</span>
                </span>
                {st.sub && <span className="block text-xs text-text-muted">{st.sub}</span>}
              </span>
            </li>
          );
        })}
      </ol>

      <section aria-live="polite" aria-label="Order status" className="flex flex-col gap-3">
        <p className="text-sm font-semibold text-text">{STATUS_TEXT[o.status] ?? o.status}</p>
        {o.status === "awaiting_escrow" && <Countdown until={o.fundBy} label={seller ? "Lock the crypto within" : "The seller locks the crypto within"} />}
        {(o.status === "escrowed" || o.status === "paid") && o.deadline && <Countdown until={o.deadline} label={o.status === "escrowed" ? "Pay within" : "Payment window"} />}
        {nextDraft && (
          <>
            <p className="text-sm text-text-2">{nextDraft.action === "approve" ? "Step 1 of 2: allow exactly this much test USDC for the escrow." : "Confirm the next step with your BitKorra lock."}</p>
            <a href={`/wallet/keys/send/${nextDraft.sendId}`} className="inline-flex h-[52px] items-center justify-center gap-2 rounded-full bg-accent px-6 text-[15px] font-bold text-on-accent hover:bg-accent-hover">
              Continue
            </a>
          </>
        )}
        {!nextDraft && moving && <p className="text-sm text-text-2">Waiting for the network…</p>}
        {busy && <p className="text-sm text-text-2">{busy}</p>}
        {error && <Notice tone="warning">{error}</Notice>}
        {seller && o.status === "paid" && <Notice tone="warning" title="Check before you release">{NEVER_RELEASE_EARLY}</Notice>}
        {!seller && o.status === "escrowed" && o.method === "bank" && <Notice>Pay from an account in your own name. Don&apos;t write crypto words in the transfer note.</Notice>}
      </section>

      {o.bank && (
        <dl aria-label={seller ? "Your bank account" : "Seller's bank"} className="flex flex-col divide-y divide-border-row rounded-card border border-border bg-surface px-4 text-sm">
          <div className="flex justify-between gap-3 py-3">
            <dt className="text-text-muted">Bank</dt>
            <dd className="text-right text-text">{o.bank.bankName}</dd>
          </div>
          <div className="flex justify-between gap-3 py-3">
            <dt className="text-text-muted">Account</dt>
            <dd className="text-right font-mono text-text">{o.bank.accountNumber}</dd>
          </div>
          <div className="flex justify-between gap-3 py-3">
            <dt className="text-text-muted">Name</dt>
            <dd className="text-right text-text">{o.bank.accountName} (verified name)</dd>
          </div>
        </dl>
      )}

      {!busy && (
        <div className="flex flex-col gap-2.5">
          {o.actions.includes("pay_naira") && (
            <Button size="lg" onClick={() => simple(`/api/beryva/p2p/orders/${o.orderId}/pay-naira`, { idempotencyKey: keyFor("naira") }, (r) => window.location.assign(`/wallet/keys/naira/${String(r.opId)}`))}>
              Pay {o.nairaText} from your naira balance
            </Button>
          )}
          {primary.map((st) => (
            <Button key={st} size="lg" variant={st === "release" || st === "fund" || st === "mark_paid" ? "primary" : "secondary"} onClick={() => (CONFIRM[st] ? setConfirming(st) : run(st))}>
              {STEP_LABEL[st]}
            </Button>
          ))}
          {(steps.includes("cancel") || steps.includes("dispute") || o.actions.includes("cancel_unfunded")) && (
            <div className="flex items-center justify-between gap-3 px-1">
              {steps.includes("cancel") ? (
                <button type="button" onClick={() => setConfirming("cancel")} className="inline-flex min-h-tap items-center text-[13px] font-semibold text-text-muted hover:text-text">
                  {STEP_LABEL.cancel}
                </button>
              ) : o.actions.includes("cancel_unfunded") ? (
                <button type="button" onClick={() => simple(`/api/beryva/p2p/orders/${o.orderId}/cancel`, {})} className="inline-flex min-h-tap items-center text-[13px] font-semibold text-text-muted hover:text-text">
                  Cancel the order
                </button>
              ) : (
                <span />
              )}
              {steps.includes("dispute") && (
                <button type="button" onClick={() => setConfirming("dispute")} className="inline-flex min-h-tap items-center text-[13px] font-semibold text-danger hover:underline">
                  {STEP_LABEL.dispute}
                </button>
              )}
            </div>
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

      <ReviewList>
        <ReviewRow label="Pay by">
          {METHOD_NAME[o.method]}
          {o.method === "naira_balance" && o.nairaPaid && ", paid"}
        </ReviewRow>
        <ReviewRow label="Network">{CHAIN_NAME[o.chain]}</ReviewRow>
        <ReviewRow label="Your wallet">
          <code className="break-all font-mono text-[13px]">{o.myAddress}</code>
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
      <h2 id="proof-title" className="text-section text-text">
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
    <section id="order-chat" aria-labelledby="chat-title" className="flex scroll-mt-4 flex-col gap-2">
      <h2 id="chat-title" className="text-section text-text">
        Order chat
      </h2>
      <div className="flex max-h-96 flex-col gap-2 overflow-y-auto rounded-card border border-border bg-surface p-3" aria-live="polite">
        {(q.data?.chat.messages ?? []).map((m) => (
          <p
            key={m.id}
            className={cn(
              "max-w-[85%] whitespace-pre-line rounded-bubble px-3 py-2 text-sm",
              m.system ? "self-center bg-transparent text-center text-xs text-text-muted" : m.mine ? "self-end rounded-br-tail bg-bubble-sent text-text" : "self-start rounded-bl-tail bg-surface-raised text-text"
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
