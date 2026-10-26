"use client";

import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { UploadedAssetRef } from "@/types/media";
import type {
  CommunityItem,
  CommunityListPage,
  CommunityMemberItem,
  CommunityPostItem,
  CommunityPostPage,
  CommunityReportItem,
  CommunityThread,
} from "@/types/api";

// Phase C-2 — Communities. Every key starts with "communities" so a mutation can refresh them all.

function withQuery(
  base: string,
  params: Record<string, string | undefined | null>,
) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
  const s = q.toString();
  return s ? `${base}?${s}` : base;
}

export function useInvalidateCommunities() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ["communities"] });
}

export function useCommunityBySlug(slug: string) {
  return useQuery({
    queryKey: ["communities", "slug", slug],
    queryFn: () =>
      api.get<{ community: CommunityItem }>(
        withQuery("/api/communities", { slug }),
      ),
    retry: false,
  });
}

export function useCommunitySearch(q: string, topic: string | null) {
  return useInfiniteQuery({
    queryKey: ["communities", "search", q, topic],
    queryFn: ({ pageParam }: { pageParam: string | null }) =>
      api.get<CommunityListPage>(
        withQuery("/api/communities", { q, topic, cursor: pageParam }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
}

export function useSuggestedCommunities() {
  return useQuery({
    queryKey: ["communities", "suggested"],
    queryFn: () =>
      api.get<{ items: CommunityItem[] }>("/api/communities/suggested"),
  });
}

export function useMyCommunities() {
  return useQuery({
    queryKey: ["communities", "mine"],
    queryFn: () => api.get<{ items: CommunityItem[] }>("/api/communities/mine"),
  });
}

export function useHomeFeed(sort: "latest" | "top", enabled = true) {
  return useInfiniteQuery({
    queryKey: ["communities", "home", sort],
    queryFn: ({ pageParam }: { pageParam: string | null }) =>
      api.get<CommunityPostPage>(
        withQuery("/api/communities/feed", { sort, cursor: pageParam }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled,
  });
}

export function useBookmarks(enabled = true) {
  return useInfiniteQuery({
    queryKey: ["communities", "bookmarks"],
    queryFn: ({ pageParam }: { pageParam: string | null }) =>
      api.get<CommunityPostPage>(
        withQuery("/api/communities/bookmarks", { cursor: pageParam }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled,
  });
}

export function useCommunityFeed(
  communityId: string,
  sort: "latest" | "top" | "media",
  enabled = true,
) {
  return useInfiniteQuery({
    queryKey: ["communities", "feed", communityId, sort],
    queryFn: ({ pageParam }: { pageParam: string | null }) =>
      api.get<CommunityPostPage>(
        withQuery(`/api/communities/${communityId}/posts`, {
          sort,
          cursor: pageParam,
        }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: enabled && communityId.length > 0,
  });
}

export function useCommunityMembers(communityId: string, enabled = true) {
  return useInfiniteQuery({
    queryKey: ["communities", "members", communityId],
    queryFn: ({ pageParam }: { pageParam: string | null }) =>
      api.get<{ items: CommunityMemberItem[]; nextCursor: string | null }>(
        withQuery(`/api/communities/${communityId}/members`, {
          cursor: pageParam,
        }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled,
  });
}

export function useCommunityModerators(communityId: string, enabled = true) {
  return useQuery({
    queryKey: ["communities", "moderators", communityId],
    queryFn: () =>
      api.get<{ items: CommunityMemberItem[] }>(
        `/api/communities/${communityId}/members?moderators=1`,
      ),
    enabled,
  });
}

export function usePostThread(postId: string) {
  return useQuery({
    queryKey: ["communities", "thread", postId],
    queryFn: () => api.get<CommunityThread>(`/api/community-posts/${postId}`),
    retry: false,
  });
}

export function useJoinRequests(communityId: string, enabled = true) {
  return useQuery({
    queryKey: ["communities", "requests", communityId],
    queryFn: () =>
      api.get<{ items: CommunityMemberItem[] }>(
        `/api/communities/${communityId}/requests`,
      ),
    enabled,
  });
}

export function useBannedMembers(communityId: string, enabled = true) {
  return useQuery({
    queryKey: ["communities", "banned", communityId],
    queryFn: () =>
      api.get<{ items: CommunityMemberItem[] }>(
        `/api/communities/${communityId}/banned`,
      ),
    enabled,
  });
}

export function useCommunityReports(communityId: string, enabled = true) {
  return useQuery({
    queryKey: ["communities", "reports", communityId],
    queryFn: () =>
      api.get<{ items: CommunityReportItem[] }>(
        `/api/communities/${communityId}/reports`,
      ),
    enabled,
  });
}

// --- Mutations -------------------------------------------------------------

/** Any community mutation: run it, then refresh every community query. */
function useCommunityMutation<TArgs, TResult>(
  fn: (args: TArgs) => Promise<TResult>,
) {
  const invalidate = useInvalidateCommunities();
  return useMutation({ mutationFn: fn, onSuccess: () => void invalidate() });
}

export interface CommunityFormInput {
  name: string;
  description?: string;
  topic: string;
  rules: { title: string; details?: string }[];
  joinType: "open" | "request";
}

export const useCreateCommunity = () =>
  useCommunityMutation((input: CommunityFormInput) =>
    api.post<{ community: CommunityItem }>("/api/communities", input),
  );

export const useUpdateCommunity = (communityId: string) =>
  useCommunityMutation(
    (
      changes: Partial<CommunityFormInput> & {
        banner?: UploadedAssetRef | null;
        avatar?: UploadedAssetRef | null;
      },
    ) =>
      api.patch<{ community: CommunityItem }>(
        `/api/communities/${communityId}`,
        changes,
      ),
  );

export const useDeleteCommunity = (communityId: string) =>
  useCommunityMutation(() => api.delete(`/api/communities/${communityId}`));

export const useJoinCommunity = (communityId: string) =>
  useCommunityMutation(() =>
    api.post<{ status: "active" | "pending" }>(
      `/api/communities/${communityId}/join`,
      { acceptRules: true },
    ),
  );

export const useLeaveCommunity = (communityId: string) =>
  useCommunityMutation(() => api.post(`/api/communities/${communityId}/leave`));

export const useMuteCommunity = (communityId: string) =>
  useCommunityMutation((muted: boolean) =>
    api.put(`/api/communities/${communityId}/mute`, { muted }),
  );

export const useCreateCommunityPost = (communityId: string) =>
  useCommunityMutation(
    (input: { text?: string; media?: UploadedAssetRef[]; parentId?: string }) =>
      api.post<{ post: CommunityPostItem }>(
        `/api/communities/${communityId}/posts`,
        input,
      ),
  );

export function usePostToggle(kind: "like" | "repost" | "bookmark") {
  return useMutation({
    mutationFn: ({ postId, on }: { postId: string; on: boolean }) =>
      on
        ? api.post<{ on: boolean; likeCount?: number; repostCount?: number }>(
            `/api/community-posts/${postId}/${kind}`,
          )
        : api.delete<{ on: boolean; likeCount?: number; repostCount?: number }>(
            `/api/community-posts/${postId}/${kind}`,
          ),
  });
}

export const useDeleteCommunityPost = () =>
  useCommunityMutation((postId: string) =>
    api.delete(`/api/community-posts/${postId}`),
  );
export const useRemoveCommunityPost = () =>
  useCommunityMutation((postId: string) =>
    api.post(`/api/community-posts/${postId}/remove`),
  );
export const useReportCommunityPost = () =>
  useMutation({
    mutationFn: ({
      postId,
      reason,
      details,
    }: {
      postId: string;
      reason: string;
      details?: string;
    }) =>
      api.post(`/api/community-posts/${postId}/report`, {
        reason,
        ...(details ? { details } : {}),
      }),
  });

export const usePinPost = (communityId: string) =>
  useCommunityMutation((postId: string | null) =>
    api.put(`/api/communities/${communityId}/pin`, { postId }),
  );

export const useAnswerJoinRequest = (communityId: string) =>
  useCommunityMutation(
    ({ userId, approve }: { userId: string; approve: boolean }) =>
      api.post(`/api/communities/${communityId}/requests/${userId}`, {
        approve,
      }),
  );

export const useSetModerator = (communityId: string) =>
  useCommunityMutation(
    ({ userId, moderator }: { userId: string; moderator: boolean }) =>
      api.put(`/api/communities/${communityId}/members/${userId}/moderator`, {
        moderator,
      }),
  );

export const useRemoveMember = (communityId: string) =>
  useCommunityMutation((userId: string) =>
    api.post(`/api/communities/${communityId}/members/${userId}/remove`),
  );

export const useBanMember = (communityId: string) =>
  useCommunityMutation(({ userId, ban }: { userId: string; ban: boolean }) =>
    ban
      ? api.post(`/api/communities/${communityId}/members/${userId}/ban`)
      : api.delete(`/api/communities/${communityId}/members/${userId}/ban`),
  );

/** Phase A-1: hand a report the moderators can't settle to Beryl. */
export const useEscalateReports = (communityId: string) =>
  useCommunityMutation((postId: string) =>
    api.post(`/api/communities/${communityId}/reports/${postId}/escalate`),
  );

export const useDismissReports = (communityId: string) =>
  useCommunityMutation((postId: string) =>
    api.post(`/api/communities/${communityId}/reports/${postId}/dismiss`),
  );
