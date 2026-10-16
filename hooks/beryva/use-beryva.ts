"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { BeryvaAccountView, LinkedWalletView, WalletBalancesView } from "@/types/beryva";

// Phase I-3: Beryva account, linked wallets and balances.

export function useBeryvaAccount() {
  return useQuery({
    queryKey: ["beryva", "account"],
    queryFn: () => api.get<{ account: BeryvaAccountView }>("/api/beryva/account"),
    retry: false,
  });
}

export function useOpenBeryva() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<{ account: BeryvaAccountView }>("/api/beryva/account/open", { agree: true }),
    onSuccess: (data) => queryClient.setQueryData(["beryva", "account"], data),
  });
}

export function useLinkedWallets(enabled = true) {
  return useQuery({
    queryKey: ["beryva", "wallets"],
    queryFn: () => api.get<{ wallets: LinkedWalletView[] }>("/api/beryva/wallets"),
    enabled,
  });
}

export function useWalletBalances(enabled = true) {
  return useQuery({
    queryKey: ["beryva", "balances"],
    queryFn: () => api.get<{ items: WalletBalancesView[]; checkedAt: string }>("/api/beryva/wallets/balances"),
    enabled,
    retry: false,
    staleTime: 15_000,
  });
}

function useInvalidateWallets() {
  const queryClient = useQueryClient();
  return () => Promise.all([queryClient.invalidateQueries({ queryKey: ["beryva"] })]);
}

export function useRequestLinkMessage() {
  return useMutation({
    mutationFn: (address: string) => api.post<{ message: string; expiresAt: string }>("/api/beryva/wallets/nonce", { address }),
  });
}

export function useLinkWallet() {
  const invalidate = useInvalidateWallets();
  return useMutation({
    mutationFn: (input: { message: string; signature: string; nickname?: string }) =>
      api.post<{ wallet: LinkedWalletView; alreadyLinked: boolean }>("/api/beryva/wallets", input),
    onSuccess: () => invalidate(),
  });
}

export function useUpdateWallet() {
  const invalidate = useInvalidateWallets();
  return useMutation({
    mutationFn: ({ walletId, ...patch }: { walletId: string; nickname?: string | null; main?: true }) =>
      api.patch<{ wallet: LinkedWalletView }>(`/api/beryva/wallets/${walletId}`, patch),
    onSuccess: () => invalidate(),
  });
}

export function useUnlinkWallet() {
  const invalidate = useInvalidateWallets();
  return useMutation({
    mutationFn: (walletId: string) => api.delete<{ ok: true }>(`/api/beryva/wallets/${walletId}`),
    onSuccess: () => invalidate(),
  });
}
