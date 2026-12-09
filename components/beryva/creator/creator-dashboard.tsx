"use client";

import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Image as ImageIcon, Video } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { SectionLabel, TopBar } from "@/components/ui/top-bar";
import { cn } from "@/lib/utils";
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
 *
 * Phase UI: the Creator design (docs/design/new-ui/bitkorra/Creator.html):
 * the earnings card with tips, unlocks and paid-post counts, then your paid
 * posts and recent support as rows in cards.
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
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-5 pb-6 pt-6">
      <TopBar title="Creator" backHref="/wallet" backLabel="Back to Wallet" />
      <p className="-mt-1 flex flex-wrap gap-2">
        <TestnetBadge />
        {keyStatus?.hasWallet && <LockBadge locked={locked} />}
      </p>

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
          <div>
            <PaidPosts posts={d.paidPosts} />
            <Recent d={d} />
            <Supporters d={d} />
          </div>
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
  const [first, ...more] = d.earnings;
  const tips = d.earnings.reduce((n, e) => n + e.tips, 0);
  const unlocks = d.earnings.reduce((n, e) => n + e.sales, 0);
  return (
    <section aria-labelledby="earnings" className="rounded-card border border-border bg-surface p-[18px]">
      <h2 id="earnings" className="text-xs text-text-muted">
        Earned so far
      </h2>
      {first ? (
        <>
          <p className="mt-1 text-[32px] font-extrabold leading-tight tabular-nums text-text">{first.totalText}</p>
          <p className="text-[13px] text-text-muted">{first.chainLabel} · paid straight to your wallet</p>
          {more.length > 0 && (
            <ul className="mt-2 flex flex-col gap-0.5">
              {more.map((e) => (
                <li key={`${e.chain}-${e.asset}`} className="text-sm text-text-2">
                  <span className="font-bold tabular-nums text-text">{e.totalText}</span> on {e.chainLabel}
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <p className="mt-1 text-sm text-text-2">No tips or sales yet. People can tip you from your posts and your profile.</p>
      )}
      <dl className="mt-3.5 grid grid-cols-3 gap-2">
        {[
          [tips, tips === 1 ? "Tip" : "Tips"],
          [unlocks, unlocks === 1 ? "Unlock" : "Unlocks"],
          [d.paidPosts.length, d.paidPosts.length === 1 ? "Paid post" : "Paid posts"],
        ].map(([n, label]) => (
          <div key={String(label)} className="flex flex-col-reverse rounded-[14px] bg-bg px-3 py-2.5">
            <dt className="text-xs text-text-muted">{label}</dt>
            <dd className="text-lg font-extrabold tabular-nums text-text">{n}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-xs text-text-muted">After the protocol fee (0% now). These numbers come from the networks themselves. Test coins have no real value.</p>
    </section>
  );
}

function Supporters({ d }: { d: DashboardView }) {
  if (d.supporters.length === 0) return null;
  return (
    <section aria-labelledby="supporters">
      <SectionLabel id="supporters">Top supporters</SectionLabel>
      <ol className="card-list">
        {d.supporters.map((s) => {
          const label = s.user ? s.user.name : `${s.address.slice(0, 6)}…${s.address.slice(-4)}`;
          return (
            <li key={`${s.chain}-${s.address}`} className="flex min-h-[60px] items-center gap-3 py-3 text-sm">
              <Avatar name={s.user?.name ?? label} src={s.user?.avatarUrl ?? null} size="sm" className="h-9 w-9" />
              <span className="min-w-0 flex-1 truncate text-text">
                {s.user ? (
                  <>
                    <b className="font-semibold">{s.user.name}</b> <span className="text-text-muted">@{s.user.username}</span>
                  </>
                ) : (
                  <code className="font-mono">{label}</code>
                )}
              </span>
              <span className="shrink-0 text-right font-bold text-accent">{s.totals.map((t) => t.text).join(", ")}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Recent({ d }: { d: DashboardView }) {
  if (d.recent.length === 0) return null;
  return (
    <section aria-labelledby="recent">
      <SectionLabel id="recent">Recent support</SectionLabel>
      <ul className="card-list">
        {d.recent.map((r) => {
          const who = r.from.name ?? `${r.from.address.slice(0, 6)}…${r.from.address.slice(-4)}`;
          return (
            <li key={r.explorerUrl}>
              <a href={r.explorerUrl} target="_blank" rel="noopener noreferrer" className="flex min-h-[64px] items-center gap-3 py-3 text-sm hover:opacity-90">
                <Avatar name={who} size="sm" className="h-9 w-9" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-text">
                    <b className="font-semibold">{who}</b> {r.kind === "tip" ? "tipped you" : "unlocked a post"}
                  </span>
                  {r.note && <span className="block truncate text-xs text-text-2">&ldquo;{r.note}&rdquo;</span>}
                  <span className="flex items-center gap-1 text-xs text-text-muted">
                    <time dateTime={r.at}>{formatRelativeTime(r.at)}</time> · {r.chain === "solana" ? "Solana" : "Sepolia"}
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    <span className="sr-only">View on the explorer (opens in a new tab)</span>
                  </span>
                </span>
                <span className="shrink-0 font-bold tabular-nums text-accent">+{r.amountText}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function PaidPosts({ posts }: { posts: (PaidPostView & { sales: number })[] }) {
  if (posts.length === 0) return null;
  return (
    <section aria-labelledby="paid">
      <SectionLabel id="paid">Your paid posts</SectionLabel>
      <ul className="card-list">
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

  const video = p.kinds[0] === "video";
  const state = p.status === "registering" ? "Registering on chain…" : p.status === "failed" ? "Not registered" : p.open ? "On sale" : "Sales closed";
  return (
    <li className="flex flex-col gap-2 py-3">
      <div className="flex items-center gap-3">
        <span className="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-[12px] bg-bg text-text-muted" aria-hidden="true">
          {p.previewUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={p.previewUrl} alt="" className="h-full w-full object-cover" />
          ) : video ? (
            <Video className="h-[18px] w-[18px]" />
          ) : (
            <ImageIcon className="h-[18px] w-[18px]" />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-text">{video ? "Video post" : "Photo post"}</span>
          <span className="block truncate text-xs text-text-muted">
            {p.priceText} on {p.chainLabel} · {p.sales} {p.sales === 1 ? "unlock" : "unlocks"}
            {p.encryptedCids.length > 0 && " · IPFS"}
          </span>
        </span>
        <span className={cn("shrink-0 text-[13px] font-bold", p.status === "active" && p.open ? "text-accent" : "text-text-muted")}>{state}</span>
      </div>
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
