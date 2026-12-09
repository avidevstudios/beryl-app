"use client";

import { useMemo, useState } from "react";
import { ChevronDown, ShieldCheck, Users, ClipboardList } from "lucide-react";
import { MainTopBar } from "@/components/nav/main-top-bar";
import { Avatar } from "@/components/ui/avatar";
import { EmptyState } from "@/components/ui/empty-state";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { SkeletonList } from "@/components/ui/skeleton";
import { Tabs } from "@/components/ui/tabs";
import { TestnetBadge } from "@/components/beryva/testnet";
import { CHAIN_NAME, METHOD_NAME, Pick, STATUS_TEXT, WalletPicker, walletChoices, walletKey, type TradeWallet } from "@/components/beryva/p2p/parts";
import { nairaLabel, useMarket, useMyOrders, useP2pWallets, type AdView } from "@/hooks/beryva/use-p2p";
import { newIdempotencyKey } from "@/hooks/beryva/use-creator";
import { api, ApiError } from "@/lib/api-client";
import { P2P_ASSETS, type P2pAsset, type P2pChain, type PaymentMethod } from "@/lib/beryva/p2p/config";

/**
 * Phase I-8: the P2P market. Buy or sell test crypto for naira with other
 * Beryl people; the crypto waits in Beryl's escrow contract until the seller
 * releases it, so neither side has to trust the other with it.
 *
 * Phase UI: the P2P design (docs/design/new-ui/bitkorra/P2P.html). Network,
 * pay-with, amount and sort stay, under "More filters".
 */
type Tab = "buy" | "sell" | "orders";

export function MarketScreen() {
  const [tab, setTab] = useState<Tab>("buy");
  const [chain, setChain] = useState<P2pChain | "all">("all");
  const [asset, setAsset] = useState<P2pAsset | "all">("all");
  const [method, setMethod] = useState<PaymentMethod | "all">("all");
  const [amountText, setAmountText] = useState("");
  const [sort, setSort] = useState<"price" | "completion" | "speed">("price");
  const [taking, setTaking] = useState<AdView | null>(null);
  // "My orders" sits beside the title (P2P design); Buy / Sell remember where you were.
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const amount = /^\d{1,9}$/.test(amountText.trim()) ? Number(amountText.trim()) * 100 : undefined;
  const market = useMarket({ want: side, chain: chain === "all" ? undefined : chain, asset: asset === "all" ? undefined : asset, method: method === "all" ? undefined : method, amount });
  const orders = useMyOrders();
  const showOrders = tab === "orders";

  const ads = useMemo(() => {
    const list = [...(market.data?.ads ?? [])];
    if (sort === "completion") list.sort((a, b) => (b.merchant.stats.completionPercent ?? -1) - (a.merchant.stats.completionPercent ?? -1));
    else if (sort === "speed") list.sort((a, b) => (a.merchant.stats.avgReleaseSeconds ?? Infinity) - (b.merchant.stats.avgReleaseSeconds ?? Infinity));
    return list;
  }, [market.data, sort]);

  const coins = [...new Set(chain === "all" ? [...P2P_ASSETS.solana, ...P2P_ASSETS.sepolia] : P2P_ASSETS[chain])];

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col px-[22px] pb-6 pt-7">
      {/* Phase UI: the P2P design. A main tab: the title, My orders, the escrow line, Buy / Sell, coin chips, offer cards. */}
      <MainTopBar
        title={<span className="text-title sm:text-title-lg">P2P market</span>}
        account
        bell
        actions={
          <button
            type="button"
            aria-pressed={showOrders}
            onClick={() => setTab(showOrders ? side : "orders")}
            aria-label="My orders"
            className={cn(
              // Phase UI: under 420 px only the icon shows, so "P2P market" never gets cut off.
              "inline-flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-full text-[13px] font-semibold transition-colors duration-fast min-[420px]:px-3.5",
              showOrders ? "bg-light text-on-accent" : "border border-line/[0.16] bg-surface text-text hover:bg-surface-raised"
            )}
          >
            <ClipboardList className="h-5 w-5 min-[420px]:hidden" aria-hidden="true" />
            <span className="hidden min-[420px]:inline" aria-hidden="true">
              My orders
            </span>
          </button>
        }
      />
      <p className="mt-2 flex items-start gap-1.5 text-xs leading-normal text-text-2">
        <ShieldCheck className="mt-px h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
        <span>
          The crypto is locked in escrow on chain before you pay. The seller releases it once the naira arrives. If something goes wrong, open a dispute and BitKorra decides.
        </span>
      </p>
      <p className="mt-2 flex flex-wrap items-center gap-2">
        <TestnetBadge />
        <a href="/wallet/p2p/ads" className="inline-flex min-h-tap items-center px-1 text-[13px] font-semibold text-accent-text hover:text-accent-hover">
          My ads
        </a>
      </p>

      {showOrders ? (
        <div className="mt-2">
          <OrdersList orders={orders.data?.orders} loading={orders.isLoading} />
        </div>
      ) : (
        <>
          <Tabs
            label="P2P"
            variant="segmented"
            className="mt-3 rounded-xl p-1"
            items={[
              { value: "buy", label: "Buy" },
              { value: "sell", label: "Sell" },
            ]}
            value={side}
            onChange={(v) => {
              setSide(v);
              setTab(v);
            }}
          />
          <Tabs
            label="Coin"
            className="mt-3.5"
            items={[{ value: "all" as const, label: "All coins" }, ...coins.map((a) => ({ value: a, label: a }))]}
            value={asset}
            onChange={(v) => setAsset(v as P2pAsset | "all")}
          />
          <details className="group mt-3 rounded-card border border-border bg-surface px-4">
            <summary className="flex min-h-tap cursor-pointer list-none items-center justify-between gap-2 text-[13px] font-semibold text-text">
              More filters
              <ChevronDown className="h-4 w-4 text-text-muted transition-transform group-open:rotate-180" aria-hidden="true" />
            </summary>
            <div className="flex flex-col gap-3 pb-4">
              <Pick
                label="Network"
                value={chain}
                options={[{ value: "all", label: "All" }, { value: "solana", label: "Solana" }, { value: "sepolia", label: "Sepolia" }]}
                onChange={(v) => {
                  setChain(v);
                  setAsset("all");
                }}
              />
              <Pick label="Pay with" value={method} options={[{ value: "all", label: "Any" }, { value: "bank", label: "Bank" }, { value: "naira_balance", label: "Naira balance" }]} onChange={setMethod} />
              <Field label="Amount in naira" hint="Only ads that take this amount.">
                {(p) => <Input {...p} inputMode="numeric" placeholder="e.g. 20000" value={amountText} onChange={(e) => setAmountText(e.target.value)} />}
              </Field>
              <Pick label="Sort by" value={sort} options={[{ value: "price", label: "Best price" }, { value: "completion", label: "Completion" }, { value: "speed", label: "Fastest release" }]} onChange={setSort} />
            </div>
          </details>
          <div className="mt-3.5">
            {market.isLoading ? (
              <SkeletonList rows={3} label="Loading ads" />
            ) : market.error ? (
              <Notice tone="warning" title="Couldn't load the market">
                {market.error instanceof ApiError ? market.error.message : "Try again in a minute."}
              </Notice>
            ) : ads.length === 0 ? (
              <EmptyState icon={<Users aria-hidden="true" />} title="No ads match" description="Try other filters, or post your own ad." />
            ) : (
              <ul className="flex flex-col gap-2.5" aria-label="Ads">
                {ads.map((ad) => (
                  <li key={ad.adId}>
                    <AdCard ad={ad} want={side} onTake={() => setTaking(ad)} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
      {taking && <TakeSheet ad={taking} want={side} onClose={() => setTaking(null)} />}
    </div>
  );
}

function AdCard({ ad, want, onTake }: { ad: AdView; want: "buy" | "sell"; onTake: () => void }) {
  const s = ad.merchant.stats;
  const price = ad.price ? nairaLabel(ad.price) : null;
  return (
    <article className="rounded-card border border-border bg-surface px-4 py-3.5" aria-label={`${ad.merchant.name}, ${price ? `${price} per ${ad.asset}` : "price unavailable"}`}>
      <div className="flex items-center gap-2.5">
        <Avatar name={ad.merchant.name} src={ad.merchant.avatarUrl ?? null} size="sm" className="h-[34px] w-[34px]" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-text">
            {ad.merchant.name} <span className="text-xs font-normal text-text-muted">@{ad.merchant.username}</span>
          </p>
          <p className="truncate text-[11px] text-text-muted">
            {s.orders} orders, {s.completionPercent === null ? "no completion rate yet" : `${s.completionPercent}% completed`}
            {s.avgReleaseSeconds !== null && `, releases in about ${Math.max(1, Math.round(s.avgReleaseSeconds / 60))} min`}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <span className="sr-only">{price ? `${price} per ${ad.asset}` : "Price unavailable"}</span>
          <p aria-hidden="true" className="text-[17px] font-extrabold tabular-nums text-text">
            {price ?? "No price"}
          </p>
          <p aria-hidden="true" className="text-[11px] text-text-muted">
            per {ad.asset}
            {ad.priceType === "floating" && ad.marginPercent !== null && `, market ${ad.marginPercent >= 0 ? "+" : ""}${ad.marginPercent}%`}
          </p>
        </div>
      </div>
      <div className="mt-3 flex items-end justify-between gap-3">
        <p className="min-w-0 text-xs leading-normal text-text-2">
          {nairaLabel(ad.minNgn)} to {nairaLabel(ad.maxNgn)} · {CHAIN_NAME[ad.chain]} · {ad.methods.map((m) => METHOD_NAME[m]).join(", ")} · pay within {ad.windowMinutes} min
        </p>
        <Button size="sm" variant={want === "buy" ? "primary" : "light"} onClick={onTake} className="h-[38px] shrink-0 px-[18px]">
          {want === "buy" ? `Buy ${ad.asset}` : `Sell ${ad.asset}`}
        </Button>
      </div>
      {ad.terms && <p className="mt-2 whitespace-pre-line text-xs text-text-muted">{ad.terms}</p>}
    </article>
  );
}

function TakeSheet({ ad, want, onClose }: { ad: AdView; want: "buy" | "sell"; onClose: () => void }) {
  const wallets = useP2pWallets();
  const choices = walletChoices(wallets.data, ad.chain);
  const [picked, setPicked] = useState<TradeWallet | null>(null);
  const wallet = picked && choices.some((c) => walletKey(c) === walletKey(picked)) ? picked : (choices[0] ?? null);
  const [method, setMethod] = useState<PaymentMethod>(ad.methods.includes("naira_balance") && ad.side === "buy" ? "naira_balance" : ad.methods[0]!);
  const [nairaText, setNairaText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useMemo(() => newIdempotencyKey(), []);
  const kobo = /^\d{1,9}$/.test(nairaText.trim()) ? Number(nairaText.trim()) * 100 : null;
  const coins = kobo && ad.price ? kobo / ad.price : null;

  const submit = async () => {
    if (!kobo || !wallet) return;
    setBusy(true);
    setError(null);
    try {
      const { order } = await api.post<{ order: { orderId: string } }>("/api/beryva/p2p/orders", {
        adId: ad.adId,
        naira: kobo,
        method,
        wallet: wallet.source === "beryva" ? { source: "beryva" } : { source: "external", address: wallet.address },
        idempotencyKey: key,
      });
      window.location.assign(`/wallet/p2p/order/${order.orderId}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't open the order. Try again.");
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={want === "buy" ? `Buy ${ad.asset} from ${ad.merchant.name}` : `Sell ${ad.asset} to ${ad.merchant.name}`}
      description={`${CHAIN_NAME[ad.chain]}, test coins only.`}
      onClose={onClose}
      footer={
        <Button onClick={submit} loading={busy} loadingText="Opening…" disabled={!kobo || !wallet}>
          Open the order
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Amount in naira" hint={`${nairaLabel(ad.minNgn)} to ${nairaLabel(ad.maxNgn)}`}>
          {(p) => <Input {...p} inputMode="numeric" value={nairaText} onChange={(e) => setNairaText(e.target.value)} placeholder="e.g. 20000" />}
        </Field>
        {coins !== null && (
          <p className="text-sm text-text">
            About {coins.toLocaleString("en-NG", { maximumFractionDigits: 6 })} {ad.asset}
          </p>
        )}
        {ad.methods.length > 1 && <Pick label="Pay with" value={method} options={ad.methods.map((m) => ({ value: m, label: METHOD_NAME[m] }))} onChange={setMethod} />}
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-text">{want === "buy" ? "Receive the crypto in" : "Lock the crypto from"}</span>
          <WalletPicker choices={choices} value={wallet} onChange={setPicked} />
        </div>
        {want === "sell" && <Notice tone="warning">You lock the crypto in escrow first. Only release it once the naira is really in your account.</Notice>}
        {error && <Notice tone="warning">{error}</Notice>}
      </div>
    </Dialog>
  );
}

function OrdersList({ orders, loading }: { orders: { orderId: string; ref: string; role: string; status: string; amountText: string; nairaText: string; createdAt: string }[] | undefined; loading: boolean }) {
  if (loading) return <SkeletonList rows={3} label="Loading your orders" />;
  if (!orders?.length) return <EmptyState icon={<Users aria-hidden="true" />} title="No orders yet" description="Buy or sell from an ad to start one." />;
  return (
    <ul className="flex flex-col gap-2" aria-label="Your orders">
      {orders.map((o) => (
        <li key={o.orderId}>
          <a href={`/wallet/p2p/order/${o.orderId}`} className="block rounded-card border border-border bg-surface px-4 py-3.5 transition-colors duration-fast hover:bg-surface-raised">
            <p className="text-sm font-semibold text-text">
              {o.role === "buyer" ? "Buy" : "Sell"} {o.amountText} for {o.nairaText}
            </p>
            <p className="text-xs text-text-muted">
              {o.ref} · {STATUS_TEXT[o.status] ?? o.status}
            </p>
          </a>
        </li>
      ))}
    </ul>
  );
}
