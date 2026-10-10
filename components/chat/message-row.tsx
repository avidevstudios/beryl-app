"use client";

import { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";
import { ChevronDown } from "lucide-react";
import { MessageBubble } from "@/components/chat/message-bubble";
import { MessageActionsMenu, type MessageActionHandlers } from "@/components/chat/message-actions-menu";
import type { AvailableActions, ThreadMessage } from "@/lib/message-actions";

const LONG_PRESS_MS = 500;

type BubbleProps = Omit<ComponentProps<typeof MessageBubble>, "message" | "toolbar" | "status">;

interface MessageRowProps extends BubbleProps {
  message: ThreadMessage;
  viewerId: string;
  actions: AvailableActions;
  handlers: MessageActionHandlers;
}

/**
 * Phase 10 — one persisted message plus its action menu. The menu opens
 * from the hover button (desktop), a long press (touch) or right-click,
 * and only when at least one action is allowed.
 */
export function MessageRow({ message, viewerId, actions, handlers, ...bubbleProps }: MessageRowProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const hasActions = Object.values(actions).some(Boolean);
  const isMine = bubbleProps.isMine;

  const cancelPress = () => {
    if (pressTimer.current) clearTimeout(pressTimer.current);
    pressTimer.current = null;
  };
  useEffect(() => cancelPress, []);

  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const myReaction = message.reactions.find((r) => r.userId === viewerId)?.emoji ?? null;

  return (
    <div
      id={`message-${message.messageId}`}
      className="group relative"
      onTouchStart={() => {
        if (!hasActions) return;
        cancelPress();
        pressTimer.current = setTimeout(() => setMenuOpen(true), LONG_PRESS_MS);
      }}
      onTouchMove={cancelPress}
      onTouchEnd={cancelPress}
      onTouchCancel={cancelPress}
      onContextMenu={(e) => {
        if (!hasActions) return;
        e.preventDefault();
        setMenuOpen(true);
      }}
    >
      <MessageBubble
        {...bubbleProps}
        message={message}
        status="sent"
        toolbar={
          hasActions ? (
            <button
              ref={triggerRef}
              type="button"
              aria-label="Message actions"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((open) => !open)}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-text-muted opacity-0 transition-opacity hover:bg-surface-elevated focus:opacity-100 group-hover:opacity-100 aria-expanded:opacity-100"
            >
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null
        }
      />
      {menuOpen && (
        <MessageActionsMenu
          actions={actions}
          myReaction={myReaction}
          align={isMine ? "end" : "start"}
          onClose={closeMenu}
          triggerRef={triggerRef}
          {...handlers}
        />
      )}
    </div>
  );
}
