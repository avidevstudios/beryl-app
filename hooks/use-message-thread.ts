"use client";

import { useCallback, useMemo, useState } from "react";
import { useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { applyThreadEvent, type ThreadEvent, type ThreadMessage } from "@/lib/message-actions";

interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/**
 * Phase 10 — the message list of one open chat/group: paginated history
 * (the useChatMessages / useGroupMessages cache) plus live messages held
 * locally, the same split ChatWindow already used (see its comment). Now
 * that messages change after arriving (edits, deletes, reactions, ticks),
 * every change goes through applyEvent, which patches BOTH places with
 * the same pure applyThreadEvent — no page-boundary surgery, just a map
 * over the items. "Delete for me" hides a message locally.
 */
export function useMessageThread<T extends ThreadMessage>(
  kind: "chat" | "group",
  conversationId: string,
  historyData: InfiniteData<Page<T>> | undefined
) {
  const queryClient = useQueryClient();
  const [liveMessages, setLiveMessages] = useState<Map<string, T>>(new Map());
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set());

  const addLiveMessage = useCallback((message: T) => {
    setLiveMessages((prev) => {
      if (prev.has(message.messageId)) return prev;
      return new Map(prev).set(message.messageId, message);
    });
  }, []);

  const applyEvent = useCallback(
    (event: ThreadEvent) => {
      const queryKey = [kind === "chat" ? "chat-messages" : "group-messages", conversationId];
      queryClient.setQueryData<InfiniteData<Page<T>>>(queryKey, (data) => {
        if (!data) return data;
        let anyChanged = false;
        const pages = data.pages.map((page) => {
          let changed = false;
          const items = page.items.map((m) => {
            const next = applyThreadEvent(m, event);
            if (next !== m) changed = true;
            return next;
          });
          if (!changed) return page;
          anyChanged = true;
          return { ...page, items };
        });
        return anyChanged ? { ...data, pages } : data;
      });
      setLiveMessages((prev) => {
        let next: Map<string, T> | null = null;
        for (const [id, m] of prev) {
          const updated = applyThreadEvent(m, event);
          if (updated !== m) (next ??= new Map(prev)).set(id, updated);
        }
        return next ?? prev;
      });
    },
    [kind, conversationId, queryClient]
  );

  const hideMessage = useCallback((messageId: string) => {
    setHiddenIds((prev) => new Set(prev).add(messageId));
  }, []);

  const historyOldestFirst = useMemo(() => {
    const pages = historyData?.pages ?? [];
    // Pages arrive newest-page-first (page 0 = most recent N messages);
    // within a page, items are also newest-first (server sort order).
    // Reverse both levels to get oldest-to-newest for top-to-bottom display.
    return [...pages].reverse().flatMap((page) => [...page.items].reverse());
  }, [historyData]);

  const messages = useMemo(() => {
    const seen = new Set(historyOldestFirst.map((m) => m.messageId));
    const live = Array.from(liveMessages.values())
      .filter((m) => !seen.has(m.messageId))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return [...historyOldestFirst, ...live].filter((m) => !hiddenIds.has(m.messageId));
  }, [historyOldestFirst, liveMessages, hiddenIds]);

  return { messages, addLiveMessage, applyEvent, hideMessage };
}
