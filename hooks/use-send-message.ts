import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { MessageView } from "@/types/api";
import type { UploadedAssetRef } from "@/types/media";

/** A bare string is still accepted (text-only, Phase 5 shape); Phase 7 adds verified attachment references. */
export type SendMessageBody = string | { text?: string; attachments?: UploadedAssetRef[] };

export function toSendMessagePayload(body: SendMessageBody): { text?: string; attachments?: UploadedAssetRef[] } {
  if (typeof body === "string") return { text: body };
  return {
    ...(body.text ? { text: body.text } : {}),
    ...(body.attachments && body.attachments.length > 0 ? { attachments: body.attachments } : {}),
  };
}

export function useSendMessage(chatId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: SendMessageBody) =>
      api.post<{ message: MessageView }>(`/api/chats/${chatId}/messages`, toSendMessagePayload(body)),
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
