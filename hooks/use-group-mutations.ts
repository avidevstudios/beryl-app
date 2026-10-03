import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { GroupInfo } from "@/types/api";
import type { UploadedAssetRef } from "@/types/media";

interface CreateGroupInput {
  name: string;
  description?: string;
  memberIds: string[];
}

interface CreateGroupResponse {
  groupId: string;
  addedMemberIds: string[];
  rejectedMemberIds: { userId: string; reason: string }[];
}

export function useCreateGroup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateGroupInput) => api.post<CreateGroupResponse>("/api/groups", input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["groups"] }),
  });
}

export function useUpdateGroup(groupId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    // avatarUrl removed in Phase 7 — the server no longer accepts it here; use useUpdateGroupAvatar.
    mutationFn: (input: Partial<Pick<GroupInfo, "name" | "description">> & { permissions?: Partial<GroupInfo["permissions"]> }) =>
      api.patch<GroupInfo>(`/api/groups/${groupId}`, input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["group-info", groupId] });
      queryClient.invalidateQueries({ queryKey: ["groups"] });
    },
  });
}

/** Phase 7 — sets the avatar from an asset already uploaded to Cloudinary (see hooks/use-media-upload.ts); the server verifies it before saving. */
export function useUpdateGroupAvatar(groupId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (asset: UploadedAssetRef) => api.put<GroupInfo>(`/api/groups/${groupId}/avatar`, { asset }),
    onSuccess: (info) => {
      queryClient.setQueryData(["group-info", groupId], info);
      queryClient.invalidateQueries({ queryKey: ["groups"] });
    },
  });
}

export function useAddGroupMembers(groupId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (memberIds: string[]) =>
      api.post<{
        addedMemberIds: string[];
        requestedMemberIds?: string[];
        rejectedMemberIds: { userId: string; reason: string }[];
      }>(
        `/api/groups/${groupId}/members`,
        { memberIds }
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["group-members", groupId] });
      queryClient.invalidateQueries({ queryKey: ["group-info", groupId] });
      queryClient.invalidateQueries({ queryKey: ["group-join-requests", groupId] });
    },
  });
}

export function useRemoveGroupMember(groupId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => api.delete<{ removed: boolean }>(`/api/groups/${groupId}/members/${userId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["group-members", groupId] });
      queryClient.invalidateQueries({ queryKey: ["group-info", groupId] });
    },
  });
}

export function usePromoteMember(groupId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => api.post<{ promoted: boolean }>(`/api/groups/${groupId}/members/${userId}/promote`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["group-members", groupId] }),
  });
}

export function useDemoteMember(groupId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => api.post<{ demoted: boolean }>(`/api/groups/${groupId}/members/${userId}/demote`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["group-members", groupId] }),
  });
}

export function useLeaveGroup(groupId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<{ left: boolean; groupDeleted: boolean }>(`/api/groups/${groupId}/leave`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["groups"] }),
  });
}

export function useDeleteGroup(groupId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.delete<{ deleted: boolean }>(`/api/groups/${groupId}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["groups"] }),
  });
}
