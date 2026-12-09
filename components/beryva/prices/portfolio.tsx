"use client";

import type { ReactNode } from "react";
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
 * Phase UI: the Main design: a small NGN / USD switch, the total at 40 px / 800.
 */
export function CurrencyToggle({ value, onChange, className }: { value: Currency; onChange: (c: Currency) => void; className?: string }) {
  return (
    <Tabs
      label="Currency"
      variant="segmented"
      size="sm"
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
  if (change === null || percent === null) return <span className={cn("text-[13px] text-text-muted", className)}>24-hour change not available</span>;
  return (
    <span className={cn("text-[13px] tabular-nums text-text-muted", className)}>
      <span className={percent > 0 ? "text-success" : percent < 0 ? "text-danger" : undefined}>
        {formatMoneyChange(change, currency)} ({formatPercent(percent)})
      </span>{" "}
      in 24 hours
    </span>
  );
}

export function PriceSourceNote({ prices, currency }: { prices: PricesView; currency: Currency }) {
  const time = new Date(prices.updatedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return (
    <p className="text-[11px] leading-relaxed text-text-muted">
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
  action,
}: {
  assets: WalletAssetView[];
  prices: PricesView | undefined;
  pricesError: unknown;
  loading: boolean;
  currency: Currency;
  onCurrency: (c: Currency) => void;
  /** Beside the label: the refresh button. */
  action?: ReactNode;
}) {
  const portfolio = prices
    ? buildPortfolio(
        assets.map((a) => ({ asset: a.key, amount: a.ok ? a.amount : null, decimals: walletAsset(a.key)!.decimals })),
        prices.prices.map((p) => ({ asset: p.asset, price: currency === "usd" ? p.usd : p.ngn, change24h: currency === "usd" ? p.change24h.usd : p.change24h.ngn }))
      )
    : null;
  const missingNames = portfolio?.missing.map((k) => walletAsset(k)?.symbol ?? k) ?? [];

  return (
    <section aria-labelledby="portfolio-title" className="flex flex-col">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-1">
          <h2 id="portfolio-title" className="text-[13px] font-normal text-text-muted">
            Portfolio value
          </h2>
          {action}
        </div>
        <CurrencyToggle value={currency} onChange={onCurrency} />
      </div>
      {loading ? (
        <div className="mt-2 flex flex-col gap-2">
          <Skeleton className="h-10 w-48" />
          <Skeleton className="h-4 w-56" />
        </div>
      ) : !prices || !portfolio ? (
        <p role="alert" className="mt-2 text-sm text-text-2">
          {pricesError instanceof ApiError ? pricesError.message : "Prices aren't available right now. Your balances below are still up to date."}
        </p>
      ) : (
        <>
          <p className="mt-1.5 text-[40px] font-extrabold leading-tight tracking-[-1.2px] tabular-nums text-text" aria-live="polite">
            {formatMoney(portfolio.total, currency)}
          </p>
          <ChangeLine change={portfolio.change} percent={portfolio.changePercent} currency={currency} className="mt-0.5" />
          {missingNames.length > 0 && <p className="mt-1 text-xs text-text-muted">Not counted: {missingNames.join(", ")} (balance not available just now).</p>}
        </>
      )}
      <div className="mt-1.5 flex flex-col gap-0.5">
        {prices && <PriceSourceNote prices={prices} currency={currency} />}
        <p className="text-[11px] leading-relaxed text-text-muted">{TEST_COINS_NOTE}</p>
      </div>
    </section>
  );
}
