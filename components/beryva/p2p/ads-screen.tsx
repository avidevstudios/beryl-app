"use client";

import { useState } from "react";
import { ArrowLeft } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, inputClassName } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { SkeletonList } from "@/components/ui/skeleton";
import { TestnetBadge } from "@/components/beryva/testnet";
import { CHAIN_NAME, METHOD_NAME, Pick, WalletPicker, walletChoices, walletKey, type TradeWallet } from "@/components/beryva/p2p/parts";
import { nairaLabel, useMyAds, useP2pWallets, type AdView } from "@/hooks/beryva/use-p2p";
import { useBanks } from "@/hooks/beryva/use-naira";
import { api, ApiError } from "@/lib/api-client";
import { P2P_ASSETS, TERMS_MAX, type P2pAsset, type P2pChain, type PaymentMethod } from "@/lib/beryva/p2p/config";

/**
 * Phase I-8: the person's own P2P ads: post (Tier 2 verification), edit,
 * pause, resume and delete. A sell ad paid by bank names an account in the
 * seller's own verified name.
 */
export function AdsScreen() {
  const ads = useMyAds();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<AdView | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const setStatus = async (ad: AdView, status: "active" | "paused" | "deleted") => {
    setError(null);
    try {
      await api.patch(`/api/beryva/p2p/ads/${ad.adId}`, { status });
      await qc.invalidateQueries({ queryKey: ["beryva", "p2p"] });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "That didn't work. Try again.");
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 py-6">
      <div className="flex items-center gap-2">
        <a href="/wallet/p2p" className="inline-flex min-h-tap items-center gap-1.5 rounded text-sm font-medium text-text hover:underline">
          <ArrowLeft className="h-5 w-5" aria-hidden="true" /> P2P
        </a>
        <span className="flex-1" />
        <TestnetBadge />
      </div>
      <div className="flex items-center gap-2">
        <h1 className="flex-1 font-display text-xl font-semibold text-text">My ads</h1>
        <Button size="sm" onClick={() => setEditing("new")}>
          Post an ad
        </Button>
      </div>
      {error && <Notice tone="warning">{error}</Notice>}
      {ads.isLoading ? (
        <SkeletonList rows={2} label="Loading your ads" />
      ) : ads.error ? (
        <Notice tone="warning">{ads.error instanceof ApiError ? ads.error.message : "Couldn't load your ads."}</Notice>
      ) : !ads.data?.ads.length ? (
        <Notice title="No ads yet">Post an ad to buy or sell test crypto for naira. Posting needs Tier 2 verification.</Notice>
      ) : (
        <ul className="flex flex-col gap-3" aria-label="Your ads">
          {ads.data.ads.map((ad) => (
            <li key={ad.adId}>
              <Card className="flex flex-col gap-2">
                <p className="font-medium text-text">
                  {ad.side === "sell" ? "Selling" : "Buying"} {ad.asset} on {CHAIN_NAME[ad.chain]}
                </p>
                <p className="text-sm text-text">
                  {ad.price ? `${nairaLabel(ad.price)} per ${ad.asset}` : "Price unavailable"}
                  {ad.priceType === "floating" && ` (market ${ad.marginPercent! >= 0 ? "+" : ""}${ad.marginPercent}%)`}
                </p>
                <p className="text-sm text-text-muted">
                  {nairaLabel(ad.minNgn)} to {nairaLabel(ad.maxNgn)} · {ad.methods.map((m) => METHOD_NAME[m]).join(", ")} · {ad.windowMinutes} min
                  {ad.bankName && ` · ${ad.bankName}`}
                </p>
                <p className="text-sm text-text">
                  {ad.status === "active" ? "Live" : ad.status === "auto_paused" ? "Paused by BitKorra" : "Paused"}
                  {ad.pausedReason && <span className="block text-text-muted">{ad.pausedReason}</span>}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setEditing(ad)}>
                    Edit
                  </Button>
                  {ad.status === "active" ? (
                    <Button size="sm" variant="secondary" onClick={() => setStatus(ad, "paused")}>
                      Pause
                    </Button>
                  ) : (
                    <Button size="sm" variant="secondary" onClick={() => setStatus(ad, "active")}>
                      Resume
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => setStatus(ad, "deleted")}>
                    Delete
                  </Button>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {editing && <AdForm ad={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function AdForm({ ad, onClose }: { ad: AdView | null; onClose: () => void }) {
  const qc = useQueryClient();
  const wallets = useP2pWallets();
  const banks = useBanks();
  const [side, setSide] = useState<"sell" | "buy">(ad?.side ?? "sell");
  const [chain, setChain] = useState<P2pChain>(ad?.chain ?? "solana");
  const [asset, setAsset] = useState<P2pAsset>(ad?.asset ?? "USDC");
  const [priceType, setPriceType] = useState<"fixed" | "floating">(ad?.priceType ?? "fixed");
  const [price, setPrice] = useState(ad?.priceType === "fixed" && ad.price ? String(ad.price / 100) : "");
  const [margin, setMargin] = useState(ad?.marginPercent !== null && ad?.marginPercent !== undefined ? String(ad.marginPercent) : "0");
  const [min, setMin] = useState(ad ? String(ad.minNgn / 100) : "");
  const [max, setMax] = useState(ad ? String(ad.maxNgn / 100) : "");
  const [methods, setMethods] = useState<PaymentMethod[]>(ad?.methods ?? ["bank"]);
  const [bankCode, setBankCode] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [windowMinutes, setWindowMinutes] = useState<"15" | "30" | "60">(String(ad?.windowMinutes ?? 30) as "15" | "30" | "60");
  const [terms, setTerms] = useState(ad?.terms ?? "");
  const [picked, setPicked] = useState<TradeWallet | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const choices = walletChoices(wallets.data, chain);
  const wallet = picked && choices.some((c) => walletKey(c) === walletKey(picked)) ? picked : (choices[0] ?? null);
  const assetNow = P2P_ASSETS[chain].includes(asset) ? asset : P2P_ASSETS[chain][0]!;
  const needsBank = side === "sell" && methods.includes("bank") && (!ad || bankCode !== "" || accountNumber !== "" || !ad.bankName);

  const toggle = (m: PaymentMethod) => setMethods((now) => (now.includes(m) ? now.filter((x) => x !== m) : [...now, m]));

  const submit = async () => {
    setBusy(true);
    setError(null);
    const kobo = (t: string) => Math.round(Number(t.trim().replace(/,/g, "")) * 100);
    const body: Record<string, unknown> = {
      priceType,
      ...(priceType === "fixed" ? { price: price.trim() } : { marginPercent: Number(margin) }),
      minNgn: kobo(min),
      maxNgn: kobo(max),
      methods,
      windowMinutes: Number(windowMinutes),
      terms,
      ...(needsBank ? { bank: { bankCode, accountNumber: accountNumber.trim() } } : {}),
    };
    if (!ad) Object.assign(body, { side, chain, asset: assetNow, wallet: wallet?.source === "external" ? { source: "external", address: wallet.address } : { source: "beryva" } });
    try {
      if (ad) await api.patch(`/api/beryva/p2p/ads/${ad.adId}`, body);
      else await api.post("/api/beryva/p2p/ads", body);
      await qc.invalidateQueries({ queryKey: ["beryva", "p2p"] });
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't save the ad. Try again.");
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={ad ? "Edit the ad" : "Post an ad"}
      description="Test coins only. Buyers see your name, completion rate and terms."
      onClose={onClose}
      footer={
        <Button onClick={submit} loading={busy} loadingText="Saving…" disabled={(!ad && !wallet) || methods.length === 0}>
          {ad ? "Save" : "Post"}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        {!ad && (
          <>
            <Pick label="I want to" value={side} options={[{ value: "sell", label: "Sell crypto" }, { value: "buy", label: "Buy crypto" }]} onChange={setSide} />
            <Pick label="Network" value={chain} options={[{ value: "solana", label: "Solana devnet" }, { value: "sepolia", label: "Ethereum Sepolia" }]} onChange={setChain} />
            <Pick label="Coin" value={assetNow} options={P2P_ASSETS[chain].map((a) => ({ value: a, label: a }))} onChange={setAsset} />
          </>
        )}
        <Pick label="Price" value={priceType} options={[{ value: "fixed", label: "Fixed" }, { value: "floating", label: "Follows the market" }]} onChange={setPriceType} />
        {priceType === "fixed" ? (
          <Field label={`Naira per ${ad?.asset ?? assetNow}`}>{(p) => <Input {...p} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="e.g. 1600" />}</Field>
        ) : (
          <Field label="Percent above or below the market price" hint="Between -20 and 20.">
            {(p) => <Input {...p} inputMode="decimal" value={margin} onChange={(e) => setMargin(e.target.value)} />}
          </Field>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Minimum (₦)">{(p) => <Input {...p} inputMode="numeric" value={min} onChange={(e) => setMin(e.target.value)} placeholder="1000" />}</Field>
          <Field label="Maximum (₦)">{(p) => <Input {...p} inputMode="numeric" value={max} onChange={(e) => setMax(e.target.value)} placeholder="50000" />}</Field>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-text">Buyers pay by</span>
          <div className="flex flex-wrap gap-2">
            {(["bank", "naira_balance"] as const).map((m) => (
              <Button key={m} type="button" size="sm" role="checkbox" aria-checked={methods.includes(m)} variant={methods.includes(m) ? "primary" : "secondary"} onClick={() => toggle(m)}>
                {METHOD_NAME[m]}
              </Button>
            ))}
          </div>
        </div>
        {side === "sell" && methods.includes("bank") && (
          <>
            {ad?.bankName && <p className="text-sm text-text-muted">Buyers pay into your {ad.bankName} account. Fill these in only to change it.</p>}
            <Field label="Bank">
              {(p) => (
                <select {...p} className={inputClassName} value={bankCode} onChange={(e) => setBankCode(e.target.value)}>
                  <option value="">Pick a bank</option>
                  {banks.data?.banks.map((b) => (
                    <option key={b.code} value={b.code}>
                      {b.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="Account number" hint="It must be in your own verified name.">
              {(p) => <Input {...p} inputMode="numeric" maxLength={10} value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)} />}
            </Field>
          </>
        )}
        <Pick label="Payment window" value={windowMinutes} options={[{ value: "15", label: "15 min" }, { value: "30", label: "30 min" }, { value: "60", label: "60 min" }]} onChange={setWindowMinutes} />
        <Field label="Terms" hint={`Up to ${TERMS_MAX} characters.`}>
          {(p) => <textarea {...p} className={inputClassName} rows={3} maxLength={TERMS_MAX} value={terms} onChange={(e) => setTerms(e.target.value)} />}
        </Field>
        {!ad && (
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-text">{side === "sell" ? "Lock the crypto from" : "Receive the crypto in"}</span>
            <WalletPicker choices={choices} value={wallet} onChange={setPicked} />
          </div>
        )}
        {error && <Notice tone="warning">{error}</Notice>}
      </div>
    </Dialog>
  );
}
