"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { AdView } from "@/server/beryva/p2p/ads.service";
import type { ChatView, OrderView } from "@/server/beryva/p2p/orders.service";
import type { P2pAsset, P2pChain, PaymentMethod } from "@/lib/beryva/p2p/config";

// Phase I-8: the P2P market.

export type { AdView, ChatView, OrderView };

export interface P2pWallets {
  beryva: boolean;
  wallets: { chain: P2pChain; address: string; source: "signin" | "linked" }[];
}

export function useP2pWallets() {
  return useQuery({ queryKey: ["beryva", "p2p", "wallets"], queryFn: () => api.get<P2pWallets>("/api/beryva/p2p/wallets"), staleTime: 60_000 });
}

export function useMarket(f: { want: "buy" | "sell"; chain?: P2pChain; asset?: P2pAsset; amount?: number; method?: PaymentMethod }) {
  const q = new URLSearchParams({ want: f.want });
  if (f.chain) q.set("chain", f.chain);
  if (f.asset) q.set("asset", f.asset);
  if (f.amount) q.set("amount", String(f.amount));
  if (f.method) q.set("method", f.method);
  return useQuery({ queryKey: ["beryva", "p2p", "market", q.toString()], queryFn: () => api.get<{ ads: AdView[] }>(`/api/beryva/p2p/market?${q}`), staleTime: 15_000 });
}

export function useMyAds() {
  return useQuery({ queryKey: ["beryva", "p2p", "ads"], queryFn: () => api.get<{ ads: AdView[] }>("/api/beryva/p2p/ads") });
}

export function useMyOrders() {
  return useQuery({ queryKey: ["beryva", "p2p", "orders"], queryFn: () => api.get<{ orders: OrderView[] }>("/api/beryva/p2p/orders"), refetchInterval: 15_000 });
}

const OPEN = new Set(["awaiting_escrow", "escrowed", "paid", "disputed"]);

/** An order, followed every 5 seconds while it's open. */
export function useOrder(orderId: string) {
  return useQuery({
    queryKey: ["beryva", "p2p", "order", orderId],
    queryFn: () => api.get<{ order: OrderView }>(`/api/beryva/p2p/orders/${orderId}`),
    refetchInterval: (q) => (OPEN.has(q.state.data?.order.status ?? "awaiting_escrow") ? 5_000 : false),
  });
}

export function useOrderChat(orderId: string, live: boolean) {
  return useQuery({ queryKey: ["beryva", "p2p", "chat", orderId], queryFn: () => api.get<{ chat: ChatView }>(`/api/beryva/p2p/orders/${orderId}/chat`), refetchInterval: live ? 5_000 : false });
}

export function useOrderProof(orderId: string) {
  return useQuery({
    queryKey: ["beryva", "p2p", "proof", orderId],
    queryFn: () => api.get<{ items: { proofId: string; fileName: string; size: number; mine: boolean; at: string }[] }>(`/api/beryva/p2p/orders/${orderId}/proof`),
  });
}

/** Kobo as "₦12,500" (whole naira unless there are kobo). */
export function nairaLabel(kobo: number): string {
  return `₦${(kobo / 100).toLocaleString("en-NG", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}
