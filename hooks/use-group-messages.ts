import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import { toSendMessagePayload, type SendMessageBody } from "@/hooks/use-send-message";
import type { GroupMessagePage, GroupMessageView } from "@/types/api";

function buildUrl(groupId: string, cursor: string | null | undefined): string {
  const base = `/api/groups/${groupId}/messages`;
  return cursor ? `${base}?cursor=${encodeURIComponent(cursor)}` : base;
}

/** Message HISTORY only — same design as use-chat-messages.ts: live/pending messages are layered on top locally by GroupChatWindow, not spliced into this cache. */
export function useGroupMessages(groupId: string) {
  return useInfiniteQuery({
    queryKey: ["group-messages", groupId],
    queryFn: ({ pageParam }: { pageParam: string | null }) =>
      api.get<GroupMessagePage>(buildUrl(groupId, pageParam)),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: groupId.length > 0,
  });
}

export function useSendGroupMessage(groupId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: SendMessageBody) =>
      api.post<{ message: GroupMessageView }>(`/api/groups/${groupId}/messages`, toSendMessagePayload(body)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["groups"] });
    },
  });
}

export function useMarkGroupRead(groupId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<{ read: boolean }>(`/api/groups/${groupId}/read`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["groups"] });
    },
  });
}

/** Phase 10 — group counterpart of useMarkChatDelivered. */
export function useMarkGroupDelivered(groupId: string) {
  return useMutation({
    mutationFn: (messageIds: string[]) => api.post<{ delivered: boolean }>(`/api/groups/${groupId}/delivered`, { messageIds }),
  });
}
