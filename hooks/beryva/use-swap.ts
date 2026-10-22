"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { SendView, SwapQuoteView } from "@/types/beryva";

// Phase I-6: Beryva Swap.

export interface SwapRequest {
  from: "ETH" | "USDC";
  amount: string;
  slippageBps: number;
  linkedWalletId?: string;
}

/** Waits until typing pauses. */
export function useDebounced<T>(value: T, ms = 400): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** A live quote, refreshed every 15 seconds while the screen is open. */
export function useSwapQuote(req: SwapRequest | null) {
  const q = new URLSearchParams();
  if (req) {
    q.set("from", req.from);
    q.set("amount", req.amount);
    q.set("slippageBps", String(req.slippageBps));
    if (req.linkedWalletId) q.set("linkedWalletId", req.linkedWalletId);
  }
  return useQuery({
    queryKey: ["beryva", "swap", "quote", q.toString()],
    queryFn: () => api.get<{ quote: SwapQuoteView }>(`/api/beryva/swap/quote?${q.toString()}`),
    enabled: Boolean(req),
    retry: false,
    refetchInterval: 15_000,
  });
}

export function useCreateSwap() {
  return useMutation({ mutationFn: (input: SwapRequest & { idempotencyKey: string }) => api.post<{ send: SendView; reused: boolean }>("/api/beryva/swaps", input) });
}

export function useCreateApproval() {
  return useMutation({
    mutationFn: (input: { idempotencyKey: string; amount: string; linkedWalletId?: string }) =>
      api.post<{ send: SendView | null; alreadyApproved: boolean }>("/api/beryva/swap/approvals", input),
  });
}

/** One send or swap step, checked every few seconds until the network has decided. */
export function useSendStatus(sendId: string | null) {
  return useQuery({
    queryKey: ["beryva", "send", sendId],
    queryFn: () => api.get<{ send: SendView }>(`/api/beryva/sends/${sendId}`),
    enabled: Boolean(sendId),
    retry: false,
    refetchInterval: (q) => {
      const s = q.state.data?.send.status;
      return s === "pending" || s === "broadcasting" ? 5_000 : false;
    },
  });
}
