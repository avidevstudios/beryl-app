"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type {
  ChatPaymentMember,
  HistoryPageView,
  PaymentStatusView,
  RecipientLookupView,
  SendLimitView,
  SendView,
  TransferView,
  WalletAssetKeyView,
} from "@/types/beryva";

// Phase I-5: sends, history, receipts and chat payments.

export interface DraftRequest {
  idempotencyKey: string;
  asset: WalletAssetKeyView;
  linkedWalletId?: string;
  to: { kind: "address"; value: string } | { kind: "username"; value: string } | { kind: "user"; userId: string } | { kind: "name"; value: string };
  amount: string;
  btcSpeed?: "slow" | "normal" | "fast";
  chat?: { chatId?: string; groupId?: string };
}

/** Pending sends are checked again this often while their screen is open. */
export const LIVE_STATUS_MS = 10_000;

const moving = (status: string | undefined) => status === "pending" || status === "broadcasting";

export function useSendLimits() {
  return useQuery({
    queryKey: ["beryva", "send", "limits"],
    queryFn: () => api.get<{ limits: SendLimitView[] }>("/api/beryva/sends/limits"),
    staleTime: 30_000,
  });
}

export function useRecipientLookup(username: string | null, asset: WalletAssetKeyView) {
  return useQuery({
    queryKey: ["beryva", "recipient", username, asset],
    queryFn: () => api.get<{ recipient: RecipientLookupView | null; noWallet?: boolean }>(`/api/beryva/recipients?username=${encodeURIComponent(username!)}&asset=${asset}`),
    enabled: Boolean(username),
    retry: false,
    staleTime: 60_000,
  });
}

/** Phase W-1: where a name.beryl pays for this asset, read from Solana devnet. */
export function useNameRecipient(name: string | null, asset: WalletAssetKeyView) {
  return useQuery({
    queryKey: ["beryva", "name-recipient", name, asset],
    queryFn: () => api.get<{ name: string; address: string }>(`/api/beryva/names/resolve?name=${encodeURIComponent(name!)}&asset=${asset}`),
    enabled: Boolean(name),
    retry: false,
    staleTime: 30_000,
  });
}

export function useChatMembers(ctx: { chatId?: string; groupId?: string } | null) {
  const q = ctx?.chatId ? `chatId=${ctx.chatId}` : ctx?.groupId ? `groupId=${ctx.groupId}` : "";
  return useQuery({
    queryKey: ["beryva", "send", "chat-members", q],
    queryFn: () => api.get<{ members: ChatPaymentMember[] }>(`/api/beryva/sends/chat-members?${q}`),
    enabled: Boolean(q),
    retry: false,
  });
}

export function useCreateDraft() {
  return useMutation({ mutationFn: (input: DraftRequest) => api.post<{ send: SendView; reused: boolean }>("/api/beryva/sends", input) });
}

export function useCancelSend() {
  return useMutation({ mutationFn: (sendId: string) => api.delete<{ ok: true }>(`/api/beryva/sends/${sendId}`) });
}

export function useHistory(filter: { asset?: WalletAssetKeyView | "NGN"; direction?: "in" | "out" }, enabled = true) {
  return useInfiniteQuery({
    queryKey: ["beryva", "history", filter.asset ?? "all", filter.direction ?? "all"],
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams();
      if (filter.asset) params.set("asset", filter.asset);
      if (filter.direction) params.set("direction", filter.direction);
      if (pageParam) params.set("cursor", pageParam);
      return api.get<HistoryPageView>(`/api/beryva/history?${params.toString()}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled,
    retry: false,
  });
}

export function useTransfer(transferId: string) {
  return useQuery({
    queryKey: ["beryva", "transfer", transferId],
    queryFn: () => api.get<{ transfer: TransferView }>(`/api/beryva/history/${transferId}`),
    retry: false,
    refetchInterval: (q) => {
      const t = q.state.data?.transfer;
      return t && (t.status === "pending" || (t.status === "confirmed" && t.confirmations < 6)) ? LIVE_STATUS_MS : false;
    },
  });
}

export function usePaymentStatus(paymentId: string) {
  return useQuery({
    queryKey: ["beryva", "payment", paymentId],
    queryFn: () => api.get<{ payment: PaymentStatusView }>(`/api/beryva/payments/${paymentId}`),
    retry: false,
    staleTime: 5_000,
    refetchInterval: (q) => (moving(q.state.data?.payment.status) ? 15_000 : false),
  });
}

export function useInviteToBeryva() {
  return useMutation({ mutationFn: (ctx: { chatId?: string; groupId?: string }) => api.post<{ ok: true }>("/api/beryva/payments/invite", ctx) });
}

export function useSendSettings(enabled = true) {
  return useQuery({
    queryKey: ["beryva", "send", "settings"],
    queryFn: () => api.get<{ settings: { sendByUsername: boolean } }>("/api/beryva/account/settings"),
    enabled,
  });
}

export function useUpdateSendSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (sendByUsername: boolean) => api.patch<{ settings: { sendByUsername: boolean } }>("/api/beryva/account/settings", { sendByUsername }),
    onSuccess: (data) => queryClient.setQueryData(["beryva", "send", "settings"], data),
  });
}

/** A random idempotency key for one send (made once per send screen, new after any edit). */
export function newIdempotencyKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
