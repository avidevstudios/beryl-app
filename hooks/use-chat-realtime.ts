"use client";

import { useEffect, useRef } from "react";
import { getSupabaseClient } from "@/lib/supabase-client";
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

  useEffect(() => {
    const client = getSupabaseClient();
    if (!client || !options.chatId) return;

    const channel = client.channel(`chat:${options.chatId}`);
    channel
      .on("broadcast", { event: "message:new" }, ({ payload }) => {
        optionsRef.current.onNewMessage?.(payload as MessageView);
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
  }, [options.chatId]);
}
