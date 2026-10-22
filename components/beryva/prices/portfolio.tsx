"use client";

import { Info } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs } from "@/components/ui/tabs";
import { ApiError } from "@/lib/api-client";
import { buildPortfolio, formatMoney, formatMoneyChange, formatPercent } from "@/lib/beryva/portfolio";
import { RATE_SOURCE, TEST_COINS_NOTE, type Currency } from "@/lib/beryva/price-config";
import { walletAsset } from "@/lib/beryva/networks";
import { cn } from "@/lib/utils";
import type { PricesView, WalletAssetView } from "@/types/beryva";

/**
 * Phase I-6: the portfolio on the wallet home. The total value of the
 * Beryva wallet in NGN or USD (a toggle remembered on this device), its
 * 24-hour change, and where the numbers come from. Test coins have no real
 * value: values use the real coin's price, for display only, and say so.
 */
export function CurrencyToggle({ value, onChange, className }: { value: Currency; onChange: (c: Currency) => void; className?: string }) {
  return (
    <Tabs
      label="Currency"
      variant="segmented"
      items={[
        { value: "ngn", label: "NGN" },
        { value: "usd", label: "USD" },
      ]}
      value={value}
      onChange={(v) => onChange(v as Currency)}
      className={className}
    />
  );
}

/** "+₦1,200.00 (+1.23%) in 24 hours": the sign carries the direction, so it never relies on colour. */
export function ChangeLine({ change, percent, currency, className }: { change: number | null; percent: number | null; currency: Currency; className?: string }) {
  if (change === null || percent === null) return <span className={cn("text-sm text-text-muted", className)}>24-hour change not available</span>;
  return (
    <span className={cn("text-sm tabular-nums", percent > 0 ? "text-success" : percent < 0 ? "text-danger" : "text-text-muted", className)}>
      {formatMoneyChange(change, currency)} ({formatPercent(percent)}) <span className="text-text-muted">in 24 hours</span>
    </span>
  );
}

export function PriceSourceNote({ prices, currency }: { prices: PricesView; currency: Currency }) {
  const time = new Date(prices.updatedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return (
    <p className="text-xs text-text-muted">
      Indicative rate from {RATE_SOURCE}
      {currency === "ngn" ? `: 1 USD ≈ ${formatMoney(prices.usdToNgn, "ngn")}` : ""}. {prices.stale ? `Prices from ${time}; newer ones aren't available right now.` : `Updated ${time}.`}
    </p>
  );
}

export function PortfolioCard({
  assets,
  prices,
  pricesError,
  loading,
  currency,
  onCurrency,
}: {
  assets: WalletAssetView[];
  prices: PricesView | undefined;
  pricesError: unknown;
  loading: boolean;
  currency: Currency;
  onCurrency: (c: Currency) => void;
}) {
  const portfolio = prices
    ? buildPortfolio(
        assets.map((a) => ({ asset: a.key, amount: a.ok ? a.amount : null, decimals: walletAsset(a.key)!.decimals })),
        prices.prices.map((p) => ({ asset: p.asset, price: currency === "usd" ? p.usd : p.ngn, change24h: currency === "usd" ? p.change24h.usd : p.change24h.ngn }))
      )
    : null;
  const missingNames = portfolio?.missing.map((k) => walletAsset(k)?.symbol ?? k) ?? [];

  return (
    <Card as="section" aria-labelledby="portfolio-title" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="portfolio-title" className="font-medium text-text">
          Portfolio value
        </h2>
        <span className="flex-1" />
        <CurrencyToggle value={currency} onChange={onCurrency} className="w-40" />
      </div>
      {loading ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-9 w-48" />
          <Skeleton className="h-4 w-56" />
        </div>
      ) : !prices || !portfolio ? (
        <p role="alert" className="text-sm text-text">
          {pricesError instanceof ApiError ? pricesError.message : "Prices aren't available right now. Your balances below are still up to date."}
        </p>
      ) : (
        <div className="flex flex-col gap-1">
          <p className="font-display text-3xl font-medium tabular-nums text-text" aria-live="polite">
            {formatMoney(portfolio.total, currency)}
          </p>
          <ChangeLine change={portfolio.change} percent={portfolio.changePercent} currency={currency} />
          {missingNames.length > 0 && <p className="text-sm text-text-muted">Not counted: {missingNames.join(", ")} (balance not available just now).</p>}
        </div>
      )}
      <p className="flex items-start gap-2 text-sm text-text">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
        <span>{TEST_COINS_NOTE}</span>
      </p>
      {prices && <PriceSourceNote prices={prices} currency={currency} />}
    </Card>
  );
}
