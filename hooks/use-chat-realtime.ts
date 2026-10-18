"use client";

import { useRef } from "react";
import { useRealtimeChannel } from "@/hooks/use-realtime-channel";
import type { ThreadEvent } from "@/lib/message-actions";
import type { MessageView } from "@/types/api";

interface UseChatRealtimeOptions {
  chatId: string;
  onNewMessage?: (message: MessageView) => void;
  onRead?: (userId: string) => void;
  onTyping?: (userId: string, isTyping: boolean) => void;
  /** Phase 10 — message:edited / :deleted / :reaction / :delivered, plus :read, as one event stream. */
  onMessageEvent?: (event: ThreadEvent) => void;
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
    "message:read": (payload) => {
      const userId = (payload as { userId: string }).userId;
      optionsRef.current.onRead?.(userId);
      optionsRef.current.onMessageEvent?.({ type: "read", userId });
    },
    "message:edited": (payload) => {
      const p = payload as { messageId: string; text: string | null; editedAt: string };
      optionsRef.current.onMessageEvent?.({ type: "edited", ...p });
    },
    "message:deleted": (payload) => {
      optionsRef.current.onMessageEvent?.({ type: "deleted", messageId: (payload as { messageId: string }).messageId });
    },
    "message:reaction": (payload) => {
      const p = payload as { messageId: string; reactions: { userId: string; emoji: string }[] };
      optionsRef.current.onMessageEvent?.({ type: "reaction", ...p });
    },
    "message:delivered": (payload) => {
      const p = payload as { userId: string; messageIds: string[] };
      optionsRef.current.onMessageEvent?.({ type: "delivered", userId: p.userId, messageIds: p.messageIds });
    },
    // Phase I-5: a Beryva payment in this conversation changed status; its bubble refreshes itself.
    "payment:updated": (payload) => {
      const paymentId = (payload as { paymentId?: string }).paymentId;
      if (paymentId && typeof window !== "undefined") window.dispatchEvent(new CustomEvent("beryva:payment-updated", { detail: { paymentId } }));
    },
    typing: (payload) => {
      const p = payload as { userId: string; isTyping: boolean };
      optionsRef.current.onTyping?.(p.userId, p.isTyping);
    },
  });
}
