"use client";

import { useEffect, useRef } from "react";
import { getSupabaseClient } from "@/lib/supabase-client";
import type { GroupMessageView } from "@/types/api";

interface UseGroupRealtimeOptions {
  groupId: string;
  onNewMessage?: (message: GroupMessageView) => void;
  onRead?: (userId: string) => void;
  onTyping?: (userId: string, isTyping: boolean) => void;
}

/**
 * Subscribes to a group's realtime channel — identical mechanics to
 * use-chat-realtime.ts, just group:{groupId} instead of chat:{chatId}.
 * Kept as a separate hook rather than a parameterized shared one because
 * the payload types (GroupMessageView vs MessageView) genuinely differ,
 * and a generic version would need type parameters threaded through
 * every call site for no real benefit at this size.
 */
export function useGroupRealtime(options: UseGroupRealtimeOptions): void {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    const client = getSupabaseClient();
    if (!client || !options.groupId) return;

    const channel = client.channel(`group:${options.groupId}`);
    channel
      .on("broadcast", { event: "message:new" }, ({ payload }) => {
        optionsRef.current.onNewMessage?.(payload as GroupMessageView);
      })
      .on("broadcast", { event: "message:read" }, ({ payload }) => {
        optionsRef.current.onRead?.((payload as { userId: string }).userId);
      })
      .on("broadcast", { event: "typing" }, ({ payload }) => {
        const p = payload as { userId: string; isTyping: boolean };
        optionsRef.current.onTyping?.(p.userId, p.isTyping);
      })
      .subscribe();

    return () => {
      client.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.groupId]);
}
