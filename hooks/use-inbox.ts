"use client";

import { useInfiniteQuery, useMutation, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { InboxFilter, InboxPage } from "@/types/api";

/** Live updates come from user:{id} (components/realtime/user-realtime.tsx); this is only a slow safety net. */
export const INBOX_FALLBACK_REFETCH_MS = 2 * 60_000;

function buildUrl(filter: InboxFilter, q: string, cursor: string | null): string {
  const params = new URLSearchParams({ filter });
  if (q) params.set("q", q);
  if (cursor) params.set("cursor", cursor);
  return `/api/inbox?${params.toString()}`;
}

/** Phase 11 — the unified chats list for one tab + search. */
export function useInbox(filter: InboxFilter, q: string) {
  return useInfiniteQuery({
    queryKey: ["inbox", filter, q],
    queryFn: ({ pageParam }: { pageParam: string | null }) => api.get<InboxPage>(buildUrl(filter, q, pageParam)),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    refetchInterval: INBOX_FALLBACK_REFETCH_MS,
  });
}

/** Mute/unmute — flips the row immediately, then lets the server's answer settle it. */
export function useMuteConversation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ kind, id, muted }: { kind: "chat" | "group"; id: string; muted: boolean }) =>
      api.put<{ isMuted: boolean }>(`/api/${kind === "chat" ? "chats" : "groups"}/${id}/mute`, { muted }),
    onMutate: ({ id, muted }) => {
      queryClient.setQueriesData<InfiniteData<InboxPage>>({ queryKey: ["inbox"] }, (data) =>
        data
          ? {
              ...data,
              pages: data.pages.map((p) => ({ ...p, items: p.items.map((i) => (i.id === id ? { ...i, isMuted: muted } : i)) })),
            }
          : data
      );
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["inbox"] });
    },
  });
}
