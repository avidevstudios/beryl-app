import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { MessageView } from "@/types/api";

export function useSendMessage(chatId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (text: string) =>
      api.post<{ message: MessageView }>(`/api/chats/${chatId}/messages`, { text }),
    onSuccess: () => {
      // Chat list's lastMessage/unreadCount/ordering all change on send —
      // simplest correct approach is to invalidate rather than hand-patch
      // every field; the list is small enough that a refetch is cheap.
      queryClient.invalidateQueries({ queryKey: ["chats"] });
    },
  });
}

export function useMarkChatRead(chatId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<{ read: boolean }>(`/api/chats/${chatId}/read`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["chats"] });
    },
  });
}
