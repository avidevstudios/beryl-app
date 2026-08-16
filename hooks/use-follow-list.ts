import { useInfiniteQuery, type InfiniteData } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { FollowCacheUpdater } from "@/hooks/use-follow";
import type { FollowListPage } from "@/types/api";

function buildUrl(base: string, cursor: string | null | undefined): string {
  if (!cursor) return base;
  return `${base}?cursor=${encodeURIComponent(cursor)}`;
}

export function useFollowersList(userId: string) {
  return useInfiniteQuery({
    queryKey: ["followers", userId],
    queryFn: ({ pageParam }: { pageParam: string | null }) =>
      api.get<FollowListPage>(buildUrl(`/api/users/${userId}/followers`, pageParam)),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: userId.length > 0,
  });
}

export function useFollowingList(userId: string) {
  return useInfiniteQuery({
    queryKey: ["following", userId],
    queryFn: ({ pageParam }: { pageParam: string | null }) =>
      api.get<FollowListPage>(buildUrl(`/api/users/${userId}/following`, pageParam)),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: userId.length > 0,
  });
}

/**
 * Cache updater for a single row inside a paginated followers/following
 * list (an InfiniteData<FollowListPage>) — finds the row by userId across
 * every loaded page and flips its isFollowing flag. Passed as FollowButton's
 * cacheUpdater prop so list rows get a real optimistic update instead of
 * silently no-opting against the single-profile updater's shape check.
 */
export function createFollowListCacheUpdater(rowUserId: string): FollowCacheUpdater {
  return (oldData, nextIsFollowing) => {
    const old = oldData as InfiniteData<FollowListPage> | undefined;
    if (!old) return oldData;
    return {
      ...old,
      pages: old.pages.map((page) => ({
        ...page,
        items: page.items.map((item) =>
          item.userId === rowUserId
            ? { ...item, relationship: { ...item.relationship, isFollowing: nextIsFollowing } }
            : item
        ),
      })),
    };
  };
}
