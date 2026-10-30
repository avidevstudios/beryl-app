"use client";

import type { SongChoice } from "@/lib/song-config";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { StatusAudience, StatusFeed, StatusItem, StatusKind, StatusViewer } from "@/types/api";
import type { UploadedAssetRef } from "@/types/media";

/** No realtime for status: refresh when the page opens and on a slow interval. */
const STATUS_REFRESH_MS = 60_000;

export function useStatusFeed() {
  return useQuery({
    queryKey: ["status", "feed"],
    queryFn: () => api.get<StatusFeed>("/api/status"),
    refetchInterval: STATUS_REFRESH_MS,
    refetchOnMount: "always",
  });
}

/** The nav dot: people with statuses you haven't opened. */
export function useUnseenStatusCount(enabled = true) {
  return useQuery({
    queryKey: ["status", "unseen"],
    queryFn: () => api.get<{ count: number }>("/api/status/unseen"),
    enabled,
    refetchInterval: STATUS_REFRESH_MS,
  });
}

export interface CreateStatusInput {
  type: StatusKind;
  text?: string;
  backgroundColor?: string;
  media?: UploadedAssetRef;
  audience: StatusAudience;
  audienceIds?: string[];
  /** Phase C-3: a song on a photo or video status. */
  song?: SongChoice;
}

export function useCreateStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateStatusInput) => api.post<{ status: StatusItem }>("/api/status", input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["status"] }),
  });
}

export function useDeleteStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (statusId: string) => api.delete<{ deleted: boolean }>(`/api/status/${statusId}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["status"] }),
  });
}

/** Opening a status. The feed refreshes when the viewer closes. */
export function useRecordStatusView() {
  return useMutation({
    mutationFn: (statusId: string) => api.post<{ viewed: boolean }>(`/api/status/${statusId}/view`),
  });
}

export function useStatusViewers(statusId: string | null) {
  return useQuery({
    queryKey: ["status", "viewers", statusId],
    queryFn: () => api.get<{ viewers: StatusViewer[] }>(`/api/status/${statusId}/viewers`),
    enabled: Boolean(statusId),
  });
}

export function useReplyToStatus() {
  return useMutation({
    mutationFn: ({ statusId, text }: { statusId: string; text: string }) => api.post<{ chatId: string }>(`/api/status/${statusId}/reply`, { text }),
  });
}
