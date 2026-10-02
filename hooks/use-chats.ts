import { useInfiniteQuery } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { ChatListPage } from "@/types/api";

function buildUrl(cursor: string | null | undefined): string {
  if (!cursor) return "/api/chats";
  return `/api/chats?cursor=${encodeURIComponent(cursor)}`;
}

export function useChats() {
  return useInfiniteQuery({
    queryKey: ["chats"],
    queryFn: ({ pageParam }: { pageParam: string | null }) => api.get<ChatListPage>(buildUrl(pageParam)),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    // Phase 9: refreshes online dots (heartbeat presence) without a global presence broadcast.
    refetchInterval: 60_000,
  });
}
