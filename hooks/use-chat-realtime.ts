"use client";

import { useRef } from "react";
import { useRealtimeChannel } from "@/hooks/use-realtime-channel";
import type { MessageView } from "@/types/api";

interface UseChatRealtimeOptions {
  chatId: string;
  onNewMessage?: (message: MessageView) => void;
  onRead?: (userId: string) => void;
  onTyping?: (userId: string, isTyping: boolean) => void;
}

/**
 * Subscribes directly to Supabase Realtime (not through our API — that's
 * the point of using it as a fan-out bus instead of a Vercel-hosted
 * WebSocket server, per docs/architecture.md §2). Callbacks are read from
 * a ref so the subscription itself only re-establishes when chatId
 * changes, not on every render where an inline callback gets a new
 * identity.
 */
export function useChatRealtime(options: UseChatRealtimeOptions): void {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  // Phase 9: a PRIVATE channel, joined only with a server-minted token that
  // permits this topic (see hooks/use-realtime-channel.ts).
  useRealtimeChannel(options.chatId ? `chat:${options.chatId}` : null, {
    "message:new": (payload) => optionsRef.current.onNewMessage?.(payload as MessageView),
    "message:read": (payload) => optionsRef.current.onRead?.((payload as { userId: string }).userId),
    typing: (payload) => {
      const p = payload as { userId: string; isTyping: boolean };
      optionsRef.current.onTyping?.(p.userId, p.isTyping);
    },
  });
}
