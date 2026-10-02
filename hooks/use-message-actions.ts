"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { ThreadEvent } from "@/lib/message-actions";
import type { QuickReaction } from "@/lib/message-actions-config";
import type { ForwardTargetResult, MessageInfo, MessageView, Reaction } from "@/types/api";

/**
 * Phase 10 — the message action mutations. Each successful response is
 * turned into the same ThreadEvent the realtime channel delivers, so the
 * actor's own screen updates immediately without waiting for (or
 * depending on) the broadcast. The chat/group list is invalidated where
 * its preview may have changed.
 */
export function useMessageActions(kind: "chat" | "group", applyEvent: (event: ThreadEvent) => void) {
  const queryClient = useQueryClient();
  const invalidateList = () => queryClient.invalidateQueries({ queryKey: [kind === "chat" ? "chats" : "groups"] });

  const edit = useMutation({
    mutationFn: ({ messageId, text }: { messageId: string; text: string }) =>
      api.patch<{ message: MessageView }>(`/api/messages/${messageId}`, { text }),
    onSuccess: ({ message }) => {
      if (message.editedAt) applyEvent({ type: "edited", messageId: message.messageId, text: message.text, editedAt: message.editedAt });
      invalidateList();
    },
  });

  const deleteForMe = useMutation({
    mutationFn: (messageId: string) => api.delete<{ deleted: "me" }>(`/api/messages/${messageId}?for=me`),
  });

  const deleteForEveryone = useMutation({
    mutationFn: (messageId: string) => api.delete<{ deleted: "everyone" }>(`/api/messages/${messageId}?for=everyone`),
    onSuccess: (_result, messageId) => {
      applyEvent({ type: "deleted", messageId });
      invalidateList();
    },
  });

  const react = useMutation({
    mutationFn: ({ messageId, emoji }: { messageId: string; emoji: QuickReaction }) =>
      api.post<{ messageId: string; reactions: Reaction[] }>(`/api/messages/${messageId}/reactions`, { emoji }),
    onSuccess: ({ messageId, reactions }) => applyEvent({ type: "reaction", messageId, reactions }),
  });

  const forward = useMutation({
    mutationFn: ({ messageId, targets }: { messageId: string; targets: { kind: "chat" | "group"; id: string }[] }) =>
      api.post<{ results: ForwardTargetResult[] }>(`/api/messages/${messageId}/forward`, { targets }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["chats"] });
      queryClient.invalidateQueries({ queryKey: ["groups"] });
    },
  });

  return { edit, deleteForMe, deleteForEveryone, react, forward };
}

export function useMessageInfo(messageId: string | null) {
  return useQuery({
    queryKey: ["message-info", messageId],
    queryFn: () => api.get<MessageInfo>(`/api/messages/${messageId}/info`),
    enabled: Boolean(messageId),
    staleTime: 0,
  });
}
