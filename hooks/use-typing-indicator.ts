import { useCallback, useEffect, useRef } from "react";
import { api } from "@/lib/api-client";

const TYPING_STOP_DELAY_MS = 3000;

/**
 * Handles OUTGOING typing broadcasts only (debounced POST to the given
 * endpoint). Incoming typing state from other participants is handled by
 * ChatWindow/GroupChatWindow directly via useChatRealtime/useGroupRealtime's
 * onTyping callback — already subscribed to the same channel for
 * messages, so there's no benefit to a second subscription here.
 *
 * Takes the full endpoint URL (not just an id) so the same hook backs
 * both private-chat typing (/api/chats/{id}/typing) and group typing
 * (/api/groups/{id}/typing) — see MessageComposer's typingEndpoint prop.
 */
export function useTypingIndicator(endpoint: string) {
  const isTypingRef = useRef(false);
  const stopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const sendTyping = useCallback(
    (isTyping: boolean) => {
      if (!endpoint) return;
      api.post(endpoint, { isTyping }).catch(() => {
        // Typing indicators are best-effort UX, not critical — a failed
        // send just means others don't see "typing…" briefly.
      });
    },
    [endpoint]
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
  }, [endpoint]);

  return { notifyTyping, stopTyping };
}
