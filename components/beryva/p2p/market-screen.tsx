"use client";

import { useMemo, useState } from "react";
import { ArrowLeft, ShieldCheck } from "lucide-react";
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
  const amount = /^\d{1,9}$/.test(amountText.trim()) ? Number(amountText.trim()) * 100 : undefined;
  const market = useMarket({ want: tab === "sell" ? "sell" : "buy", chain: chain === "all" ? undefined : chain, asset: asset === "all" ? undefined : asset, method: method === "all" ? undefined : method, amount });
  const orders = useMyOrders();

  const ads = useMemo(() => {
    const list = [...(market.data?.ads ?? [])];
    if (sort === "completion") list.sort((a, b) => (b.merchant.stats.completionPercent ?? -1) - (a.merchant.stats.completionPercent ?? -1));
    else if (sort === "speed") list.sort((a, b) => (a.merchant.stats.avgReleaseSeconds ?? Infinity) - (b.merchant.stats.avgReleaseSeconds ?? Infinity));
    return list;
  }, [market.data, sort]);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 py-6">
      <div className="flex items-center gap-2">
        <a href="/wallet" className="inline-flex min-h-tap items-center gap-1.5 rounded text-sm font-medium text-text hover:underline">
          <ArrowLeft className="h-5 w-5" aria-hidden="true" /> Wallet
        </a>
        <span className="flex-1" />
        <a href="/wallet/p2p/ads" className="inline-flex min-h-tap items-center rounded px-2 text-sm font-medium text-accent-text hover:underline">
          My ads
        </a>
        <TestnetBadge />
      </div>
      <h1 className="font-display text-xl font-semibold text-text">P2P</h1>
      <p className="flex items-start gap-2 text-sm text-text-muted">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        The crypto is locked in escrow on chain before you pay. The seller releases it once the naira arrives. If something goes wrong, open a dispute and BitKorra decides.
      </p>
      <Tabs
        label="P2P"
        variant="segmented"
        items={[
          { value: "buy", label: "Buy" },
          { value: "sell", label: "Sell" },
          { value: "orders", label: "My orders" },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === "orders" ? (
        <OrdersList orders={orders.data?.orders} loading={orders.isLoading} />
      ) : (
        <>
          <Card className="flex flex-col gap-3">
            <Pick
              label="Network"
              value={chain}
              options={[{ value: "all", label: "All" }, { value: "solana", label: "Solana" }, { value: "sepolia", label: "Sepolia" }]}
              onChange={(v) => {
                setChain(v);
                setAsset("all");
              }}
            />
            <Pick
              label="Coin"
              value={asset}
              options={[{ value: "all" as const, label: "All" }, ...[...new Set(chain === "all" ? [...P2P_ASSETS.solana, ...P2P_ASSETS.sepolia] : P2P_ASSETS[chain])].map((a) => ({ value: a, label: a }))]}
              onChange={setAsset}
            />
            <Pick label="Pay with" value={method} options={[{ value: "all", label: "Any" }, { value: "bank", label: "Bank" }, { value: "naira_balance", label: "Naira balance" }]} onChange={setMethod} />
            <Field label="Amount in naira" hint="Only ads that take this amount.">
              {(p) => <Input {...p} inputMode="numeric" placeholder="e.g. 20000" value={amountText} onChange={(e) => setAmountText(e.target.value)} />}
            </Field>
            <Pick label="Sort by" value={sort} options={[{ value: "price", label: "Best price" }, { value: "completion", label: "Completion" }, { value: "speed", label: "Fastest release" }]} onChange={setSort} />
          </Card>
          {market.isLoading ? (
            <SkeletonList rows={3} label="Loading ads" />
          ) : market.error ? (
            <Notice tone="warning" title="Couldn't load the market">
              {market.error instanceof ApiError ? market.error.message : "Try again in a minute."}
            </Notice>
          ) : ads.length === 0 ? (
            <Notice title="No ads match">Try other filters, or post your own ad.</Notice>
          ) : (
            <ul className="flex flex-col gap-3" aria-label="Ads">
              {ads.map((ad) => (
                <li key={ad.adId}>
                  <AdCard ad={ad} want={tab === "sell" ? "sell" : "buy"} onTake={() => setTaking(ad)} />
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {taking && <TakeSheet ad={taking} want={tab === "sell" ? "sell" : "buy"} onClose={() => setTaking(null)} />}
    </div>
  );
}

function AdCard({ ad, want, onTake }: { ad: AdView; want: "buy" | "sell"; onTake: () => void }) {
  const s = ad.merchant.stats;
  return (
    <Card className="flex flex-col gap-2">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="font-medium text-text">
            {ad.merchant.name} <span className="text-sm text-text-muted">@{ad.merchant.username}</span>
          </p>
          <p className="text-xs text-text-muted">
            {s.orders} orders, {s.completionPercent === null ? "no completion rate yet" : `${s.completionPercent}% completed`}
            {s.avgReleaseSeconds !== null && `, releases in about ${Math.max(1, Math.round(s.avgReleaseSeconds / 60))} min`}
          </p>
        </div>
        <Button size="sm" onClick={onTake}>
          {want === "buy" ? `Buy ${ad.asset}` : `Sell ${ad.asset}`}
        </Button>
      </div>
      <p className="text-lg font-semibold text-text">
        {ad.price ? `${nairaLabel(ad.price)} per ${ad.asset}` : "Price unavailable"}
        {ad.priceType === "floating" && ad.marginPercent !== null && <span className="ml-2 text-xs font-normal text-text-muted">market {ad.marginPercent >= 0 ? "+" : ""}{ad.marginPercent}%</span>}
      </p>
      <p className="text-sm text-text-muted">
        {nairaLabel(ad.minNgn)} to {nairaLabel(ad.maxNgn)} · {CHAIN_NAME[ad.chain]} · {ad.methods.map((m) => METHOD_NAME[m]).join(", ")} · pay within {ad.windowMinutes} min
      </p>
      {ad.terms && <p className="whitespace-pre-line text-sm text-text">{ad.terms}</p>}
    </Card>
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
  if (!orders?.length) return <Notice title="No orders yet">Buy or sell from an ad to start one.</Notice>;
  return (
    <ul className="flex flex-col gap-2" aria-label="Your orders">
      {orders.map((o) => (
        <li key={o.orderId}>
          <a href={`/wallet/p2p/order/${o.orderId}`} className="block rounded-card border-hairline border-border bg-surface px-4 py-3 hover:bg-surface-raised">
            <p className="text-sm font-medium text-text">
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
