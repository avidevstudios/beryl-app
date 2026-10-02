import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { ChatMetadata } from "@/types/api";

export function useChatMetadata(chatId: string) {
  return useQuery({
    queryKey: ["chat-metadata", chatId],
    queryFn: () => api.get<ChatMetadata>(`/api/chats/${chatId}`),
    enabled: chatId.length > 0,
    // Phase 9: keeps the header's online dot / "last seen" current (heartbeat presence, no live push).
    refetchInterval: 30_000,
  });
}
