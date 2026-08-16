import { useCallback, useEffect, useRef } from "react";
import { api } from "@/lib/api-client";

const TYPING_STOP_DELAY_MS = 3000;

/**
 * Handles OUTGOING typing broadcasts only (debounced POST to the typing
 * route). Incoming typing state from the other participant is handled by
 * ChatWindow directly via useChatRealtime's onTyping callback — it's
 * already subscribed to the same channel for messages, so there's no
 * benefit to a second subscription here.
 */
export function useTypingIndicator(chatId: string) {
  const isTypingRef = useRef(false);
  const stopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const sendTyping = useCallback(
    (isTyping: boolean) => {
      if (!chatId) return;
      api.post(`/api/chats/${chatId}/typing`, { isTyping }).catch(() => {
        // Typing indicators are best-effort UX, not critical — a failed
        // send just means the other person doesn't see "typing…" briefly.
      });
    },
    [chatId]
  );

  const notifyTyping = useCallback(() => {
    if (!isTypingRef.current) {
      isTypingRef.current = true;
      sendTyping(true);
    }
    if (stopTimerRef.current) clearTimeout(stopTimerRef.current);
    stopTimerRef.current = setTimeout(() => {
      isTypingRef.current = false;
      sendTyping(false);
    }, TYPING_STOP_DELAY_MS);
  }, [sendTyping]);

  const stopTyping = useCallback(() => {
    if (stopTimerRef.current) clearTimeout(stopTimerRef.current);
    if (isTypingRef.current) {
      isTypingRef.current = false;
      sendTyping(false);
    }
  }, [sendTyping]);

  useEffect(() => {
    return () => {
      if (stopTimerRef.current) clearTimeout(stopTimerRef.current);
      if (isTypingRef.current) sendTyping(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId]);

  return { notifyTyping, stopTyping };
}
