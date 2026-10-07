import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "@/lib/api-client";
import type { NotificationPrefs } from "@/lib/notification-prefs";
import type { BlockedUser, CurrentUser, SessionInfo } from "@/types/api";
import type { UploadedAssetRef } from "@/types/media";

/** Phase 14 — Settings data. Every endpoint only ever reads or changes the signed-in user's own settings. */

export interface ProfileChanges {
  name?: string;
  bio?: string;
  privacy?: Partial<Pick<CurrentUser["privacy"], "findByPhone" | "whoCanMessage" | "whoCanSeeLastSeen">> & {
    whoCanSeeStatus?: "everyone" | "friends";
  };
}

export function useUpdateProfile() {
  const queryClient = useQueryClient();
  return useMutation<unknown, ApiError, ProfileChanges>({
    mutationFn: (changes) => api.patch("/api/profile", changes),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["me"] }),
  });
}

export function useUpdateChannel() {
  const queryClient = useQueryClient();
  return useMutation<unknown, ApiError, { displayName?: string; bio?: string }>({
    mutationFn: (changes) => api.patch("/api/channel", changes),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["me"] }),
  });
}

/** Profile or channel photo: set from a verified upload, or remove (null). */
export function usePhoto(kind: "profile" | "channel") {
  const queryClient = useQueryClient();
  const path = kind === "profile" ? "/api/profile/photo" : "/api/channel/photo";
  return useMutation<{ avatarUrl: string | null }, ApiError, UploadedAssetRef | null>({
    mutationFn: (asset) => (asset ? api.put(path, { asset }) : api.delete(path)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["me"] }),
  });
}

export function useNotificationPrefs() {
  return useQuery<{ prefs: NotificationPrefs }, ApiError>({
    queryKey: ["settings", "notifications"],
    queryFn: () => api.get("/api/settings/notifications"),
  });
}

export function useUpdateNotificationPrefs() {
  const queryClient = useQueryClient();
  return useMutation<{ prefs: NotificationPrefs }, ApiError, Partial<NotificationPrefs>>({
    mutationFn: (changes) => api.patch("/api/settings/notifications", changes),
    onSuccess: (data) => queryClient.setQueryData(["settings", "notifications"], data),
  });
}

export function useSessions() {
  return useQuery<{ sessions: SessionInfo[] }, ApiError>({
    queryKey: ["settings", "sessions"],
    queryFn: () => api.get("/api/settings/sessions"),
  });
}

export function useRevokeSession() {
  const queryClient = useQueryClient();
  return useMutation<unknown, ApiError, string>({
    mutationFn: (sessionId) => api.delete(`/api/settings/sessions/${sessionId}`),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["settings", "sessions"] }),
  });
}

export function useRevokeOtherSessions() {
  const queryClient = useQueryClient();
  return useMutation<{ revoked: number }, ApiError, void>({
    mutationFn: () => api.post("/api/settings/sessions/revoke-others"),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["settings", "sessions"] }),
  });
}

export function useBlockedUsers() {
  return useQuery<{ users: BlockedUser[] }, ApiError>({
    queryKey: ["settings", "blocked"],
    queryFn: () => api.get("/api/settings/blocked"),
  });
}

/** Block (true) or unblock (false) someone. Everything that depends on the relationship is refetched. */
export function useBlockMutation(targetUserId: string) {
  const queryClient = useQueryClient();
  return useMutation<{ isBlocked: boolean }, ApiError, boolean>({
    mutationFn: (block) =>
      block ? api.post(`/api/users/${targetUserId}/block`) : api.delete(`/api/users/${targetUserId}/block`),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["settings", "blocked"] });
      void queryClient.invalidateQueries({ queryKey: ["personal-profile", targetUserId] });
      void queryClient.invalidateQueries({ queryKey: ["inbox"] });
    },
  });
}
