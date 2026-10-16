"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { SongChoice } from "@/lib/song-config";
import type { UploadedAssetRef } from "@/types/media";
import type { VideoCommentItem, VideoCommentPage, VideoPage, VideoPost } from "@/types/api";

// Phase 13b — channel videos. Every key starts with "videos" so a mutation can refresh them all.

function pageUrl(base: string, params: Record<string, string>, cursor: string | null) {
  const query = new URLSearchParams(params);
  if (cursor) query.set("cursor", cursor);
  const qs = query.toString();
  return qs ? `${base}?${qs}` : base;
}

export function useVideoFeed(tab: "following" | "explore") {
  return useInfiniteQuery({
    queryKey: ["videos", "feed", tab],
    queryFn: ({ pageParam }: { pageParam: string | null }) => api.get<VideoPage>(pageUrl("/api/videos", { tab }, pageParam)),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
}

export function useChannelVideos(username: string) {
  return useInfiniteQuery({
    queryKey: ["videos", "channel", username],
    queryFn: ({ pageParam }: { pageParam: string | null }) =>
      api.get<VideoPage>(pageUrl(`/api/channel/${encodeURIComponent(username)}/videos`, {}, pageParam)),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: username.length > 0,
  });
}

export function useVideo(videoId: string) {
  return useQuery({
    queryKey: ["videos", "one", videoId],
    queryFn: () => api.get<{ video: VideoPost }>(`/api/videos/${videoId}`),
    retry: false,
  });
}

function useInvalidateVideos() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ["videos"] });
}

export function usePostVideo() {
  const invalidate = useInvalidateVideos();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { media?: UploadedAssetRef; photos?: UploadedAssetRef[]; caption?: string; song?: SongChoice }) =>
      api.post<{ video: VideoPost }>("/api/videos", input),
    onSuccess: () => {
      void invalidate();
      void queryClient.invalidateQueries({ queryKey: ["channel-profile"] });
    },
  });
}

export function useUpdateVideoCaption() {
  const invalidate = useInvalidateVideos();
  return useMutation({
    mutationFn: ({ videoId, caption }: { videoId: string; caption: string }) => api.patch<{ updated: boolean }>(`/api/videos/${videoId}`, { caption }),
    onSuccess: () => void invalidate(),
  });
}

export function useDeleteVideo() {
  const invalidate = useInvalidateVideos();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (videoId: string) => api.delete<{ deleted: boolean }>(`/api/videos/${videoId}`),
    onSuccess: () => {
      void invalidate();
      void queryClient.invalidateQueries({ queryKey: ["channel-profile"] });
    },
  });
}

export function useVideoLike() {
  return useMutation({
    mutationFn: ({ videoId, like }: { videoId: string; like: boolean }) =>
      like
        ? api.post<{ liked: boolean; likeCount: number }>(`/api/videos/${videoId}/like`)
        : api.delete<{ liked: boolean; likeCount: number }>(`/api/videos/${videoId}/like`),
  });
}

export function useRecordVideoView() {
  return useMutation({ mutationFn: (videoId: string) => api.post<{ viewed: boolean }>(`/api/videos/${videoId}/view`) });
}

export function useVideoComments(videoId: string, enabled = true) {
  return useInfiniteQuery({
    queryKey: ["videos", "comments", videoId],
    queryFn: ({ pageParam }: { pageParam: string | null }) =>
      api.get<VideoCommentPage>(pageUrl(`/api/videos/${videoId}/comments`, {}, pageParam)),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled,
  });
}

export function useAddVideoComment(videoId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (text: string) => api.post<{ comment: VideoCommentItem }>(`/api/videos/${videoId}/comments`, { text }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["videos", "comments", videoId] }),
  });
}

export function useDeleteVideoComment(videoId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (commentId: string) => api.delete<{ deleted: boolean }>(`/api/videos/${videoId}/comments/${commentId}`),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["videos", "comments", videoId] }),
  });
}

/** Follow / unfollow a channel's owner from the player (the existing follow route). */
export function useFollowChannel() {
  const invalidate = useInvalidateVideos();
  return useMutation({
    mutationFn: ({ userId, follow }: { userId: string; follow: boolean }) =>
      follow ? api.post(`/api/users/${userId}/follow`) : api.delete(`/api/users/${userId}/follow`),
    onSuccess: () => void invalidate(),
  });
}

// Phase C-1: share, "Not interested", report.

export function useShareVideo() {
  return useMutation({ mutationFn: (videoId: string) => api.post<{ shareCount: number }>(`/api/videos/${videoId}/share`) });
}

export function useHideVideo() {
  return useMutation({ mutationFn: (videoId: string) => api.post<{ hidden: boolean }>(`/api/videos/${videoId}/hide`) });
}

export function useReportVideo() {
  return useMutation({
    mutationFn: ({ videoId, reason, details }: { videoId: string; reason: string; details?: string }) =>
      api.post<{ reported: boolean }>(`/api/videos/${videoId}/report`, { reason, ...(details ? { details } : {}) }),
  });
}

/** Sends a post's link into one of my chats or groups, as a normal message (the server checks who may message whom). */
export function useSendPostToChat() {
  return useMutation({
    mutationFn: ({ kind, id, text }: { kind: "chat" | "group"; id: string; text: string }) =>
      api.post(kind === "chat" ? `/api/chats/${id}/messages` : `/api/groups/${id}/messages`, { text }),
  });
}
