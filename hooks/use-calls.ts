"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { CallHistoryPage } from "@/types/api";

export type CallHistoryFilter = "all" | "missed" | "incoming" | "outgoing";

/** Phase 12b — call history; refreshed by the CallManager when a call finishes. */
export function useCallHistory(filter: CallHistoryFilter) {
  return useInfiniteQuery({
    queryKey: ["calls", filter],
    queryFn: ({ pageParam }: { pageParam: string | null }) => {
      const params = new URLSearchParams({ filter });
      if (pageParam) params.set("cursor", pageParam);
      return api.get<CallHistoryPage>(`/api/calls?${params.toString()}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
}
