"use client";

import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { SkeletonList } from "@/components/ui/skeleton";
import { NeverAskForKeys, TestnetBadge } from "@/components/beryva/testnet";
import { LockBadge } from "@/components/beryva/keys/parts";
import { ExplorerLink, TxStatusBadge } from "@/components/beryva/send/parts";
import { isLockedError, unlockPath, useAutoLock, useKeyStatus } from "@/hooks/beryva/use-keys";
import { useSendStatus } from "@/hooks/beryva/use-swap";
import { newIdempotencyKey, useCreatorDashboard, type DashboardView, type PaidPostView } from "@/hooks/beryva/use-creator";
import { api, ApiError } from "@/lib/api-client";
import { sendEvmCallsFromWallet, sendSolanaFromWallet } from "@/lib/beryva/creator/external";
import { walletErrorMessage } from "@/lib/beryva/connect";
import { solanaWalletErrorMessage } from "@/lib/wallet-auth/solana-wallet";
import { formatRelativeTime } from "@/lib/notifications";

/**
 * Phase W-2: Wallet → Creator. What tips and paid posts brought in, per
 * network and coin (after the protocol fee), read from the chains' own
 * events; top supporters; recent tips and sales with explorer links; and
 * the person's paid posts with their price and sales switch. Wallet area
 * rules (DESIGN_SPEC.md section 9): solid surfaces, test network and lock badges.
 */
export function CreatorDashboard({ stepId }: { stepId: string | null }) {
  const status = useKeyStatus();
  const keyStatus = status.data?.status;
  useAutoLock(keyStatus?.unlock ?? null);
  const dash = useCreatorDashboard();
  const step = useSendStatus(stepId);
  const qc = useQueryClient();
  const here = `/wallet/creator${stepId ? `?step=${stepId}` : ""}`;
  const locked = Boolean(keyStatus?.hasWallet && !keyStatus.unlocked) || isLockedError(dash.error);

  useEffect(() => {
    if (locked) window.location.replace(unlockPath(here));
  }, [locked, here]);
  const stepSend = step.data?.send;
  useEffect(() => {
    if (stepSend?.status === "confirmed") void qc.invalidateQueries({ queryKey: ["beryva", "creator", "dashboard"] });
  }, [stepSend?.status, qc]);

  const d = dash.data?.dashboard;
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 py-6">
      <div className="flex flex-wrap items-center gap-2">
        <a href="/wallet" className="inline-flex min-h-tap items-center gap-1.5 rounded text-sm font-medium text-text hover:underline">
          <ArrowLeft className="h-5 w-5" aria-hidden="true" /> Wallet
        </a>
        <span className="flex-1" />
        <TestnetBadge />
        {keyStatus?.hasWallet && <LockBadge locked={locked} />}
      </div>
      <h1 className="font-display text-xl font-semibold text-text">Creator</h1>
      <p className="text-sm text-text-muted">Tips and paid-post sales go straight to your own wallet. These numbers come from the networks themselves.</p>

      {stepSend && stepSend.kind === "creator" && (
        <Card className="flex flex-col gap-2" aria-live="polite">
          <span className="flex items-center gap-2 text-sm text-text">
            Your paid-post change{" "}
            <TxStatusBadge status={stepSend.status === "draft" || stepSend.status === "broadcasting" ? "pending" : stepSend.status === "cancelled" ? "failed" : stepSend.status} />
          </span>
          {stepSend.failure && <p className="text-sm text-text">{stepSend.failure}</p>}
          {stepSend.explorerUrl && <ExplorerLink href={stepSend.explorerUrl} name="the explorer" />}
        </Card>
      )}

      {status.isLoading || locked || dash.isLoading ? (
        <SkeletonList rows={4} label="Loading your creator page" />
      ) : dash.error || !d ? (
        <Notice tone="warning" title="Couldn't load your creator page">
          {dash.error instanceof ApiError ? dash.error.message : "Try again in a minute."}
        </Notice>
      ) : (
        <>
          <Earnings d={d} />
          <Supporters d={d} />
          <Recent d={d} />
          <PaidPosts posts={d.paidPosts} />
          <p className="text-xs text-text-muted">
            {d.sync.map((s) => `${s.chain === "solana" ? "Solana devnet" : "Sepolia"}: ${s.ok ? (s.lastRunAt ? `read ${formatRelativeTime(s.lastRunAt)}` : "not read yet") : "didn't answer last time"}`).join(" · ")}
          </p>
        </>
      )}
      <NeverAskForKeys />
    </div>
  );
}

function Earnings({ d }: { d: DashboardView }) {
  return (
    <section aria-labelledby="earnings" className="flex flex-col gap-2">
      <h2 id="earnings" className="font-medium text-text">
        Earnings
      </h2>
      {d.earnings.length === 0 ? (
        <p className="text-sm text-text-muted">No tips or sales yet. People can tip you from your posts and your profile.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-card border-hairline border-border">
          {d.earnings.map((e) => (
            <li key={`${e.chain}-${e.asset}`} className="flex items-center justify-between gap-3 px-4 py-3">
              <span className="flex flex-col">
                <span className="text-lg font-semibold text-text">{e.totalText}</span>
                <span className="text-xs text-text-muted">{e.chainLabel}</span>
              </span>
              <span className="text-right text-xs text-text-muted">
                {e.tips} {e.tips === 1 ? "tip" : "tips"}, {e.sales} {e.sales === 1 ? "sale" : "sales"}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-text-muted">After the protocol fee (0% now). Test coins have no real value.</p>
    </section>
  );
}

function Supporters({ d }: { d: DashboardView }) {
  if (d.supporters.length === 0) return null;
  return (
    <section aria-labelledby="supporters" className="flex flex-col gap-2">
      <h2 id="supporters" className="font-medium text-text">
        Top supporters
      </h2>
      <ol className="flex flex-col gap-2">
        {d.supporters.map((s) => (
          <li key={`${s.chain}-${s.address}`} className="flex items-center justify-between gap-3 text-sm">
            <span className="text-text">{s.user ? `${s.user.name} (@${s.user.username})` : <code className="font-mono">{`${s.address.slice(0, 6)}…${s.address.slice(-4)}`}</code>}</span>
            <span className="text-right text-text-muted">{s.totals.map((t) => t.text).join(", ")}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Recent({ d }: { d: DashboardView }) {
  if (d.recent.length === 0) return null;
  return (
    <section aria-labelledby="recent" className="flex flex-col gap-2">
      <h2 id="recent" className="font-medium text-text">
        Recent tips and sales
      </h2>
      <ul className="flex flex-col divide-y divide-border">
        {d.recent.map((r) => (
          <li key={r.explorerUrl} className="flex flex-col gap-0.5 py-2 text-sm">
            <span className="text-text">
              {r.kind === "tip" ? "Tip" : "Sale"} of {r.amountText} from {r.from.name ?? r.from.address}
            </span>
            {r.note && <span className="text-text-muted">&ldquo;{r.note}&rdquo;</span>}
            <span className="flex items-center gap-3 text-xs text-text-muted">
              <time dateTime={r.at}>{formatRelativeTime(r.at)}</time>
              <a href={r.explorerUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-accent-text hover:underline">
                View on the explorer
              </a>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function PaidPosts({ posts }: { posts: (PaidPostView & { sales: number })[] }) {
  if (posts.length === 0) return null;
  return (
    <section aria-labelledby="paid" className="flex flex-col gap-2">
      <h2 id="paid" className="font-medium text-text">
        Your paid posts
      </h2>
      <ul className="flex flex-col gap-3">
        {posts.map((p) => (
          <PaidRow key={p.paidPostId} p={p} />
        ))}
      </ul>
    </section>
  );
}

/** Price and sales changes are signed by the wallet the post was registered with. */
function PaidRow({ p }: { p: PaidPostView & { sales: number } }) {
  const [price, setPrice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const change = async (body: { price?: string; open?: boolean }) => {
    setBusy(true);
    setError(null);
    try {
      // The Beryva wallet first; if the post belongs to an outside wallet, the server says so and we use that wallet.
      let res: { step: { sendId: string | null; external: { solMessage?: string; evmCall?: { to: string; data: string; value: string } } | null; paidPost: PaidPostView } };
      try {
        res = await api.patch(`/api/beryva/creator/paid-posts/${p.paidPostId}`, { ...body, method: "beryva", idempotencyKey: newIdempotencyKey() });
      } catch (err) {
        if (!(err instanceof ApiError) || err.code !== "not_your_wallet") throw err;
        const wallet = (await api.get<{ wallets: { chain: string; address: string }[] }>("/api/beryva/creator/wallets")).wallets.find((w) => w.chain === p.chain);
        if (!wallet) throw err;
        res = await api.patch(`/api/beryva/creator/paid-posts/${p.paidPostId}`, { ...body, method: "external", wallet: wallet.address, idempotencyKey: newIdempotencyKey() });
      }
      if (res.step.sendId) {
        window.location.assign(`/wallet/keys/send/${res.step.sendId}`);
        return;
      }
      const ext = res.step.external!;
      const wallet = (await api.get<{ wallets: { chain: string; address: string }[] }>("/api/beryva/creator/wallets")).wallets.find((w) => w.chain === p.chain)!;
      const hash = ext.solMessage ? await sendSolanaFromWallet(wallet.address, ext.solMessage) : await sendEvmCallsFromWallet(wallet.address, [ext.evmCall!]);
      await api.post(`/api/beryva/creator/paid-posts/${p.paidPostId}/external`, { hash });
      setNote("Sent. It changes once the network confirms it.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : p.chain === "solana" ? solanaWalletErrorMessage(err) : walletErrorMessage(err, "sent"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="flex flex-col gap-2 rounded-card border-hairline border-border p-3">
      <span className="text-sm text-text">
        {p.priceText} on {p.chainLabel} · {p.sales} {p.sales === 1 ? "sale" : "sales"} ·{" "}
        {p.status === "registering" ? "registering on chain…" : p.status === "failed" ? "not registered" : p.open ? "on sale" : "sales closed"}
      </span>
      {p.status === "active" && (
        <div className="flex flex-wrap items-end gap-2">
          <Field label="New price" className="w-36">
            {(f) => <Input {...f} inputMode="decimal" mono value={price} onChange={(e) => setPrice(e.target.value)} />}
          </Field>
          <Button size="sm" variant="secondary" disabled={busy || !price.trim()} onClick={() => void change({ price: price.trim() })}>
            Change price
          </Button>
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => void change({ open: !p.open })}>
            {p.open ? "Close sales" : "Reopen sales"}
          </Button>
        </div>
      )}
      {note && <p className="text-sm text-text">{note}</p>}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </li>
  );
}
