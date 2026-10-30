"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { PaymentOptionsView, PaymentView } from "@/server/beryva/creator/payments.service";
import type { DashboardView } from "@/server/beryva/creator/dashboard.service";
import type { PaidPostView } from "@/server/beryva/creator/post-views";
import type { TipTargetType } from "@/lib/beryva/creator/reference";

// Phase W-2: creator tips and paid posts.

export type { PaymentOptionsView, PaymentView, DashboardView, PaidPostView };

export function useCreatorOptions(target: { type: TipTargetType; id: string } | null) {
  return useQuery({
    queryKey: ["beryva", "creator", "options", target?.type, target?.id],
    queryFn: () => api.get<{ options: PaymentOptionsView }>(`/api/beryva/creator/options?type=${target!.type}&id=${target!.id}`),
    enabled: Boolean(target),
    retry: false,
    staleTime: 30_000,
  });
}

/** A payment, followed every 4 seconds until it's confirmed, failed or cancelled. */
export function usePayment(paymentId: string) {
  return useQuery({
    queryKey: ["beryva", "creator", "payment", paymentId],
    queryFn: () => api.get<{ payment: PaymentView }>(`/api/beryva/creator/payments/${paymentId}`),
    refetchInterval: (q) => {
      const s = q.state.data?.payment.status;
      return s === "draft" || s === "pending" ? 4_000 : false;
    },
  });
}

export function useCreatorDashboard() {
  return useQuery({
    queryKey: ["beryva", "creator", "dashboard"],
    queryFn: () => api.get<{ dashboard: DashboardView }>("/api/beryva/creator/dashboard"),
    staleTime: 15_000,
  });
}

/** The creator's own paid post, followed while it's registering on chain. */
export function useOwnPaidPost(paidPostId: string | null) {
  return useQuery({
    queryKey: ["beryva", "creator", "paid", paidPostId],
    queryFn: () => api.get<{ paidPost: PaidPostView }>(`/api/beryva/creator/paid-posts/${paidPostId}`),
    enabled: Boolean(paidPostId),
    refetchInterval: (q) => (q.state.data?.paidPost.status === "registering" ? 5_000 : false),
  });
}

/** A fresh key for one review, so a double tap reviews once. */
export function newIdempotencyKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
