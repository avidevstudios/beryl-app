"use client";

import { useRef } from "react";
import { useRealtimeChannel } from "@/hooks/use-realtime-channel";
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

  // Phase 9: a PRIVATE channel, joined only with a server-minted token that
  // permits this topic (see hooks/use-realtime-channel.ts).
  useRealtimeChannel(options.groupId ? `group:${options.groupId}` : null, {
    "message:new": (payload) => optionsRef.current.onNewMessage?.(payload as GroupMessageView),
    "message:read": (payload) => optionsRef.current.onRead?.((payload as { userId: string }).userId),
    typing: (payload) => {
      const p = payload as { userId: string; isTyping: boolean };
      optionsRef.current.onTyping?.(p.userId, p.isTyping);
    },
  });
}
