import { useInfiniteQuery } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { MessagePage } from "@/types/api";

function buildUrl(chatId: string, cursor: string | null | undefined): string {
  const base = `/api/chats/${chatId}/messages`;
  if (!cursor) return base;
  return `${base}?cursor=${encodeURIComponent(cursor)}`;
}

/**
 * Returns message HISTORY only, newest-first per page (matching the
 * server's cursor order) — deliberately not merged with realtime
 * pushes here. ChatWindow layers live messages on top locally instead of
 * this hook performing cache surgery on every incoming event; see its
 * comment for why.
 */
export function useChatMessages(chatId: string) {
  return useInfiniteQuery({
    queryKey: ["chat-messages", chatId],
    queryFn: ({ pageParam }: { pageParam: string | null }) =>
      api.get<MessagePage>(buildUrl(chatId, pageParam)),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: chatId.length > 0,
  });
}
