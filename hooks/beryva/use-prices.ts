"use client";

import { useCallback, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { ChartView, PricesView, WalletAssetKeyView } from "@/types/beryva";
import type { ChartRange, Currency } from "@/lib/beryva/price-config";

// Phase I-6: prices, charts and the NGN / USD choice.

export function usePrices(enabled = true) {
  return useQuery({
    queryKey: ["beryva", "prices"],
    queryFn: () => api.get<{ prices: PricesView }>("/api/beryva/prices"),
    enabled,
    retry: false,
    staleTime: 60_000,
    // The server caches for minutes; asking every minute keeps the screen close to it.
    refetchInterval: 60_000,
  });
}

export function useChart(asset: WalletAssetKeyView, range: ChartRange) {
  return useQuery({
    queryKey: ["beryva", "chart", asset, range],
    queryFn: () => api.get<{ chart: ChartView }>(`/api/beryva/prices/${asset.toLowerCase()}/chart?range=${range}`),
    retry: false,
    staleTime: 5 * 60_000,
  });
}

const CURRENCY_KEY = "beryva-currency";

/** NGN or USD, remembered on this device (a convenience only; NGN when nothing is stored). */
export function useCurrency(): [Currency, (c: Currency) => void] {
  const [currency, setState] = useState<Currency>("ngn");
  useEffect(() => {
    try {
      const v = window.localStorage.getItem(CURRENCY_KEY);
      if (v === "usd" || v === "ngn") setState(v);
    } catch {
      // Storage blocked: NGN.
    }
  }, []);
  const set = useCallback((c: Currency) => {
    setState(c);
    try {
      window.localStorage.setItem(CURRENCY_KEY, c);
    } catch {
      // Not remembered, still switched.
    }
  }, []);
  return [currency, set];
}

/** A coin's price in the chosen currency, with its 24h change. */
export function priceOf(prices: PricesView | undefined, asset: string, currency: Currency): { price: number; change24h: number | null } | null {
  const p = prices?.prices.find((x) => x.asset === asset);
  if (!p) return null;
  return { price: currency === "usd" ? p.usd : p.ngn, change24h: currency === "usd" ? p.change24h.usd : p.change24h.ngn };
}
