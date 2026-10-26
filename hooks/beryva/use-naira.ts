"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { NairaBankResolution, NairaBankView, NairaKycView, NairaOpView, NairaRecipientView, NairaSummaryView, TradeQuoteView } from "@/types/beryva-naira";

// Phase I-7: naira accounts, KYC, transfers, payouts, buying and selling.

/** Moving naira operations are checked again this often while their screen is open. */
export const NAIRA_LIVE_MS = 8_000;

export function useNairaSummary(enabled = true) {
  return useQuery({
    queryKey: ["beryva", "naira", "summary"],
    queryFn: () => api.get<{ summary: NairaSummaryView }>("/api/beryva/naira"),
    enabled,
    retry: false,
  });
}

function useRefreshNaira() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ["beryva", "naira"] });
    void qc.invalidateQueries({ queryKey: ["beryva", "history"] });
  };
}

export function useOpenNairaAccount() {
  const refresh = useRefreshNaira();
  return useMutation({ mutationFn: () => api.post<{ account: NairaSummaryView["account"] }>("/api/beryva/naira/account"), onSuccess: refresh });
}

export function useCheckDeposits() {
  const refresh = useRefreshNaira();
  return useMutation({ mutationFn: () => api.post<{ credited: number }>("/api/beryva/naira/deposits/check"), onSuccess: refresh });
}

export function useSimulateDeposit() {
  const refresh = useRefreshNaira();
  return useMutation({ mutationFn: (body: { amount: string; senderName: string }) => api.post<{ result: string }>("/api/beryva/naira/simulate/deposit", body), onSuccess: refresh });
}

export function useNairaKyc(enabled = true) {
  return useQuery({ queryKey: ["beryva", "naira", "kyc"], queryFn: () => api.get<{ kyc: NairaKycView }>("/api/beryva/naira/kyc"), enabled, retry: false });
}

export interface IdentityRequest {
  method: "bvn" | "nin";
  number: string;
  firstName: string;
  lastName: string;
  middleName?: string;
  dateOfBirth: string;
  selfieSha256: string;
}

export function useSubmitIdentity() {
  const refresh = useRefreshNaira();
  return useMutation({ mutationFn: (body: IdentityRequest) => api.post<{ kyc: NairaKycView }>("/api/beryva/naira/kyc/identity", body), onSuccess: refresh });
}

export function useSubmitAddress() {
  const refresh = useRefreshNaira();
  return useMutation({
    mutationFn: (body: { line1: string; city: string; state: string; documentSha256: string }) => api.post<{ kyc: NairaKycView }>("/api/beryva/naira/kyc/address", body),
    onSuccess: refresh,
  });
}

export function useBanks(enabled = true) {
  return useQuery({ queryKey: ["beryva", "naira", "banks"], queryFn: () => api.get<{ banks: NairaBankView[] }>("/api/beryva/naira/banks"), enabled, staleTime: 60 * 60_000, retry: false });
}

export function useResolveAccount(bankCode: string | null, accountNumber: string | null) {
  return useQuery({
    queryKey: ["beryva", "naira", "resolve", bankCode, accountNumber],
    queryFn: () => api.get<{ account: NairaBankResolution }>(`/api/beryva/naira/banks/resolve?bankCode=${encodeURIComponent(bankCode!)}&accountNumber=${encodeURIComponent(accountNumber!)}`),
    enabled: Boolean(bankCode && accountNumber && /^\d{10}$/.test(accountNumber)),
    retry: false,
    staleTime: 5 * 60_000,
  });
}

export function useNairaRecipient(username: string | null) {
  return useQuery({
    queryKey: ["beryva", "naira", "recipient", username],
    queryFn: () => api.get<{ recipient: NairaRecipientView }>(`/api/beryva/naira/recipient?username=${encodeURIComponent(username!)}`),
    enabled: Boolean(username),
    retry: false,
    staleTime: 60_000,
  });
}

export function useDraftTransfer() {
  return useMutation({
    mutationFn: (body: { idempotencyKey: string; username: string; amount: string; note?: string }) => api.post<{ op: NairaOpView }>("/api/beryva/naira/transfers", body),
  });
}

export function useDraftPayout() {
  return useMutation({
    mutationFn: (body: { idempotencyKey: string; bankCode: string; accountNumber: string; amount: string; note?: string }) => api.post<{ op: NairaOpView }>("/api/beryva/naira/payouts", body),
  });
}

export function useCancelNairaOp() {
  return useMutation({ mutationFn: (opId: string) => api.delete<{ ok: true }>(`/api/beryva/naira/ops/${opId}`) });
}

const moving = (s: string | undefined) => s === "processing";

export function useNairaOp(opId: string, enabled = true) {
  return useQuery({
    queryKey: ["beryva", "naira", "op", opId],
    queryFn: () => api.get<{ op: NairaOpView }>(`/api/beryva/naira/ops/${opId}`),
    enabled,
    retry: false,
    refetchInterval: (q) => (moving(q.state.data?.op.status) ? NAIRA_LIVE_MS : false),
  });
}

export function useTradeQuote(input: { side: "buy" | "sell"; asset: "USDC" | "BTC"; amount: string } | null) {
  return useQuery({
    queryKey: ["beryva", "naira", "quote", input?.side, input?.asset, input?.amount],
    queryFn: () => api.get<{ quote: TradeQuoteView }>(`/api/beryva/naira/quote?side=${input!.side}&asset=${input!.asset}&amount=${encodeURIComponent(input!.amount)}`),
    enabled: Boolean(input && input.amount.trim()),
    retry: false,
    // The quote holds for 60 seconds; a live one is shown while typing.
    refetchInterval: 15_000,
  });
}

export function useDraftTrade() {
  return useMutation({
    mutationFn: (body: { idempotencyKey: string; side: "buy" | "sell"; asset: "USDC" | "BTC"; amount: string }) =>
      api.post<{ op: NairaOpView; quote: TradeQuoteView; sendId: string | null }>("/api/beryva/naira/trades", body),
  });
}
