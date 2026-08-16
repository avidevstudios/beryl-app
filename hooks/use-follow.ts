import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api-client";
import type { ChannelProfileSummary, FollowResponse } from "@/types/api";

/**
 * A cache updater knows the shape of ONE specific cache entry (a single
 * profile object, an infinite list of pages, etc.) and returns the
 * updated value given the next isFollowing state. useFollowMutation
 * doesn't know or care which shape it's given — this is what lets the
 * same mutation back both a single ChannelProfileCard and a row inside
 * a paginated followers/following list without one of them silently
 * no-opting because the cache shape didn't match what was hardcoded here.
 */
export type FollowCacheUpdater = (oldData: unknown, nextIsFollowing: boolean) => unknown;

/** Default updater for the single-profile shape ({ channelProfile: ChannelProfileSummary }) — used by ChannelProfileCard and the username-search result. */
export const profileFollowCacheUpdater: FollowCacheUpdater = (oldData, nextIsFollowing) => {
  const old = oldData as { channelProfile?: ChannelProfileSummary } | undefined;
  if (!old?.channelProfile?.relationship) return oldData;
  return {
    ...old,
    channelProfile: {
      ...old.channelProfile,
      followerCount: old.channelProfile.followerCount + (nextIsFollowing ? 1 : -1),
      relationship: { ...old.channelProfile.relationship, isFollowing: nextIsFollowing },
    },
  };
};

/**
 * Optimistic follow/unfollow. The optimism here is purely UX — every
 * server route this calls re-runs canFollow() from relationship.service.ts
 * regardless of what the client assumed, so a denied request (e.g. the
 * person blocked you moments ago on another device) rolls back cleanly
 * via onError rather than trusting the client's guess.
 */
export function useFollowMutation(
  targetUserId: string,
  queryKeyToUpdate: readonly unknown[],
  updater: FollowCacheUpdater = profileFollowCacheUpdater
) {
  const queryClient = useQueryClient();

  return useMutation<FollowResponse, ApiError, boolean>({
    mutationFn: (nextIsFollowing: boolean) =>
      nextIsFollowing
        ? api.post<FollowResponse>(`/api/users/${targetUserId}/follow`)
        : api.delete<FollowResponse>(`/api/users/${targetUserId}/follow`),

    onMutate: async (nextIsFollowing) => {
      await queryClient.cancelQueries({ queryKey: queryKeyToUpdate });
      const previous = queryClient.getQueryData(queryKeyToUpdate);
      queryClient.setQueryData(queryKeyToUpdate, (old: unknown) => updater(old, nextIsFollowing));
      return { previous };
    },

    onError: (_err, _vars, context) => {
      const ctx = context as { previous?: unknown } | undefined;
      if (ctx?.previous !== undefined) {
        queryClient.setQueryData(queryKeyToUpdate, ctx.previous);
      }
    },

    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeyToUpdate });
    },
  });
}
