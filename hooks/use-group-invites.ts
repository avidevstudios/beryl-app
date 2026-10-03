"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { GroupInvitePreview, GroupInviteStatus, GroupJoinRequest, InviteExpiry } from "@/types/api";

/** Phase 12 — the group's invite link status (settings + usage; the link itself is only returned on create/reset). */
export function useGroupInvite(groupId: string, enabled = true) {
  return useQuery({
    queryKey: ["group-invite", groupId],
    queryFn: () => api.get<{ invite: GroupInviteStatus }>(`/api/groups/${groupId}/invite`),
    enabled: enabled && groupId.length > 0,
  });
}

export function useCreateGroupInvite(groupId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { expiresIn: InviteExpiry; maxUses: number | null }) =>
      api.post<{ token: string; invite: GroupInviteStatus }>(`/api/groups/${groupId}/invite`, input),
    onSuccess: (data) => queryClient.setQueryData(["group-invite", groupId], { invite: data.invite }),
  });
}

export function useRevokeGroupInvite(groupId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.delete<{ revoked: boolean }>(`/api/groups/${groupId}/invite`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["group-invite", groupId] }),
  });
}

/** Pending join requests — admins only. */
export function useGroupJoinRequests(groupId: string, enabled = true) {
  return useQuery({
    queryKey: ["group-join-requests", groupId],
    queryFn: () => api.get<{ requests: GroupJoinRequest[] }>(`/api/groups/${groupId}/join-requests`),
    enabled: enabled && groupId.length > 0,
  });
}

export function useReviewJoinRequest(groupId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, decision }: { userId: string; decision: "approve" | "decline" }) =>
      api.post<{ approved?: boolean; declined?: boolean }>(`/api/groups/${groupId}/join-requests/${userId}/${decision}`),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["group-join-requests", groupId] });
      queryClient.invalidateQueries({ queryKey: ["group-members", groupId] });
      queryClient.invalidateQueries({ queryKey: ["group-info", groupId] });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });
}

/** /join/[token]: what the link leads to. Not retried — a bad link stays bad. */
export function useInvitePreview(token: string) {
  return useQuery({
    queryKey: ["invite-preview", token],
    queryFn: () => api.get<{ preview: GroupInvitePreview }>(`/api/invites/${token}`),
    retry: false,
    refetchOnWindowFocus: false,
  });
}

export function useJoinByLink(token: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<{ status: "joined" | "requested"; groupId: string }>(`/api/invites/${token}/join`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["invite-preview", token] });
      queryClient.invalidateQueries({ queryKey: ["inbox"] });
      queryClient.invalidateQueries({ queryKey: ["groups"] });
    },
  });
}

export function useCancelJoinRequest(groupId: string, token: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.delete<{ cancelled: boolean }>(`/api/groups/${groupId}/join-requests`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["invite-preview", token] }),
  });
}
